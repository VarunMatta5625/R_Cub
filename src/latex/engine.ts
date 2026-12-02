// TeX engine: the TikZJax WebAssembly build of TeX, driven without Node or a DOM so the same code
// runs in a Web Worker (the app) and under Node (tests). Ported from node-tikzjax / TikZJax
// (LaTeX Project Public License 1.3c); dvi2html (GPL-3.0) turns the DVI output into SVG.

import { Buffer } from "buffer";
import { dvi2html, tfmData } from "@prinsss/dvi2html";

export interface TexAssets {
  wasm: Uint8Array;
  core: Uint8Array;
  /** TeX support files (packages, libraries) keyed by file name. */
  files: Map<string, Uint8Array>;
}

export interface TexError {
  message: string;
  /** The "l.12 \\foo" context TeX prints under an error, when there is one. */
  context: string;
}

export interface TexResult {
  dvi: Uint8Array | null;
  log: string;
  error: TexError | null;
}

const PAGES = 1100;
const DATA_ADDR = (PAGES - 100) * 1024 * 64;
const END_ADDR = PAGES * 1024 * 64;

const enc = new TextEncoder();

interface OpenFile {
  filename: string;
  position: number;
  position2: number;
  erstat: number;
  eoln: boolean;
  eof?: boolean;
  content: Uint8Array;
  descriptor?: number;
  stdin?: boolean;
  stdout?: boolean;
}

/** One TeX run. All state lives here, so runs never leak into each other. */
class Session {
  private fs = new Map<string, Uint8Array>();
  private files: OpenFile[] = [];
  private memory!: ArrayBuffer;
  private view!: Int32Array;
  private exports!: Record<string, any>;
  private input = "";
  private sleeping = false;
  private done!: () => void;
  private fail!: (e: unknown) => void;
  readonly finished = new Promise<void>((resolve, reject) => {
    this.done = resolve;
    this.fail = reject;
  });
  private pending = "";
  readonly lines: string[] = [];

  constructor(private assets: TexAssets) {}

  setup(source: string, memory: ArrayBuffer) {
    this.fs.set("input.tex", enc.encode(source));
    this.memory = memory;
    this.view = new Int32Array(memory);
    this.input = " input.tex \n\\end\n";
  }

  start(exports: Record<string, any>) {
    this.exports = exports;
    try {
      exports.main();
      exports.asyncify_stop_unwind();
    } catch (e) {
      this.fail(e);
    }
  }

  output(name: string): Uint8Array | null {
    for (const f of this.files) if (f.filename === name && f.content) return f.content.slice(0, f.position);
    return null;
  }

  get log() {
    return this.lines.join("\n");
  }

  private unwind() {
    this.view[DATA_ADDR >> 2] = DATA_ADDR + 8;
    this.view[(DATA_ADDR + 4) >> 2] = END_ADDR;
    this.exports.asyncify_start_unwind(DATA_ADDR);
  }

  private open(filename: string, mode: "r" | "w"): number {
    const wasSleeping = this.sleeping;
    if (this.sleeping) {
      this.exports.asyncify_stop_rewind();
      this.sleeping = false;
    }
    let buffer: Uint8Array = new Uint8Array();
    const known = this.fs.get(filename);
    if (known) buffer = known;
    else if (/\.tfm$/.test(filename)) {
      try {
        buffer = Uint8Array.from(tfmData(filename.replace(/\.tfm$/, "")));
      } catch {
        // No metrics for this font: report "not found" to TeX instead of crashing the run.
        this.files.push({ filename, erstat: 1 } as OpenFile);
        return this.files.length - 1;
      }
    } else if (mode === "r") {
      // Opened before without error means TeX wrote it; fall through and treat it as readable.
      const seen = this.files.findIndex((f) => f.filename === filename && !f.erstat);
      if (seen === -1) {
        if (wasSleeping || /\.(aux|log|dvi)$/.test(filename)) {
          this.files.push({ filename, erstat: 1 } as OpenFile);
          return this.files.length - 1;
        }
        // Pause the WebAssembly run, fetch the support file, then resume.
        this.unwind();
        this.sleeping = true;
        setTimeout(async () => {
          try {
            const data = this.assets.files.get(filename);
            if (data) this.fs.set(filename, data);
          } catch {
            /* missing file: TeX reports it */
          }
          try {
            this.exports.asyncify_start_rewind(DATA_ADDR);
            this.exports.main();
          } catch (e) {
            this.fail(e);
          }
        }, 0);
        return -1;
      }
    }
    this.files.push({ filename, position: 0, position2: 0, erstat: 0, eoln: false, content: buffer, descriptor: this.files.length });
    return this.files.length - 1;
  }

  private write(file: OpenFile, bytes: Uint8Array) {
    while (bytes.length > file.content.length - file.position) {
      const b = new Uint8Array(1 + file.content.length * 2);
      b.set(file.content);
      file.content = b;
    }
    file.content.set(bytes, file.position);
    file.position += bytes.length;
  }

  private emit(descriptor: number, text: string) {
    const file = descriptor < 0 ? undefined : this.files[descriptor];
    if (!file || file.stdout) {
      this.pending += text;
      if (this.pending.includes("\n")) {
        const parts = this.pending.split("\n");
        this.pending = parts.pop()!;
        for (const l of parts) if (l.length) this.lines.push(l);
      }
      return;
    }
    this.write(file, enc.encode(text));
  }

  private name(length: number, pointer: number) {
    return String.fromCharCode.apply(null, Array.from(new Uint8Array(this.memory, pointer, length)));
  }

  private finish() {
    if (this.pending.length) this.lines.push(this.pending);
    this.pending = "";
    this.done();
  }

  imports() {
    const s = this;
    return {
      getCurrentMinutes: () => {
        const d = new Date();
        return 60 * d.getHours() + d.getMinutes();
      },
      getCurrentDay: () => new Date().getDate(),
      getCurrentMonth: () => new Date().getMonth() + 1,
      getCurrentYear: () => new Date().getFullYear(),
      printString(descriptor: number, x: number) {
        const length = new Uint8Array(s.memory, x, 1)[0];
        const bytes = new Uint8Array(s.memory, x + 1, length);
        s.emit(descriptor, String.fromCharCode.apply(null, Array.from(bytes)));
      },
      printBoolean: (d: number, x: number) => s.emit(d, x ? "TRUE" : "FALSE"),
      printChar(d: number, x: number) {
        const file = d < 0 ? undefined : s.files[d];
        if (file && !file.stdout) s.write(file, Uint8Array.of(x)); // raw byte: DVI and TFM data are binary
        else s.emit(d, String.fromCharCode(x));
      },
      printInteger: (d: number, x: number) => s.emit(d, x.toString()),
      printFloat: (d: number, x: number) => s.emit(d, x.toString()),
      printNewline: (d: number) => s.emit(d, "\n"),
      reset(length: number, pointer: number) {
        let filename = s.name(length, pointer).replace(/\0+$/g, "");
        if (filename.startsWith("{")) filename = filename.replace(/^{/g, "").replace(/}.*/g, "");
        if (filename.startsWith('"')) filename = filename.replace(/^"/g, "").replace(/".*/g, "");
        filename = filename.replace(/ +$/g, "").replace(/^\*/, "").replace(/^TeXfonts:/, "");
        if (filename === "TeXformats:TEX.POOL") filename = "tex.pool";
        if (filename === "TTY:") {
          s.files.push({ filename: "stdin", stdin: true, position: 0, position2: 0, erstat: 0, eoln: false, content: enc.encode(s.input) });
          return s.files.length - 1;
        }
        return s.open(filename, "r");
      },
      rewrite(length: number, pointer: number) {
        let filename = s.name(length, pointer).replace(/ +$/g, "");
        if (filename.startsWith('"')) filename = filename.replace(/^"/g, "").replace(/".*/g, "");
        if (filename === "TTY:") {
          s.files.push({ filename: "stdout", stdout: true, erstat: 0 } as OpenFile);
          return s.files.length - 1;
        }
        return s.open(filename, "w");
      },
      close() {},
      eof: (d: number) => (s.files[d].eof ? 1 : 0),
      erstat: (d: number) => s.files[d].erstat,
      eoln: (d: number) => (s.files[d].eoln ? 1 : 0),
      inputln(d: number, bypass: number, bufferp: number, firstp: number, lastp: number, _max: number, bufSize: number) {
        const file = s.files[d];
        const buffer = new Uint8Array(s.memory, bufferp, bufSize);
        const first = new Uint32Array(s.memory, firstp, 4);
        const last = new Uint32Array(s.memory, lastp, 4);
        last[0] = first[0];
        if (bypass && !file.eof && file.eoln) file.position2 += 1;
        let end = file.content.indexOf(10, file.position2);
        if (end < 0) end = file.content.length;
        if (file.position2 >= file.content.length) {
          if (file.stdin) {
            s.finish();
            return false;
          }
          file.eof = true;
          return false;
        }
        buffer.set(file.content.subarray(file.position2, end), first[0]);
        last[0] = first[0] + end - file.position2;
        while (buffer[last[0] - 1] === 32) last[0] -= 1;
        file.position2 = end;
        file.eoln = true;
        return true;
      },
      get(d: number, pointer: number, length: number) {
        const file = s.files[d];
        const buffer = new Uint8Array(s.memory);
        if (file.stdin) {
          if (file.position >= s.input.length) {
            buffer[pointer] = 13;
            file.eof = true;
            s.finish();
          } else buffer[pointer] = s.input.charCodeAt(file.position);
        } else if (file.descriptor !== undefined) {
          const n = Math.min(length, file.content.length - file.position);
          if (n <= 0) {
            buffer[pointer] = 0;
            file.eof = true;
            file.eoln = true;
            return;
          }
          buffer.set(file.content.subarray(file.position, file.position + n), pointer);
        } else {
          file.eof = true;
          file.eoln = true;
          return;
        }
        file.eoln = buffer[pointer] === 10 || buffer[pointer] === 13;
        file.position += length;
      },
      put(d: number, pointer: number, length: number) {
        s.write(s.files[d], new Uint8Array(s.memory, pointer, length).slice());
      },
      tex_final_end: () => s.finish(),
    };
  }
}

/** The first "! ..." error TeX printed, with its "l.N" context line. */
export function extractError(log: string): TexError | null {
  const lines = log.split("\n");
  const i = lines.findIndex((l) => l.startsWith("!"));
  if (i < 0) return null;
  let message = lines[i].replace(/^!\s*/, "").trim();
  // "! LaTeX Error: ..." keeps its detail on the same line; "! Package pgf Error" continues below.
  let context = "";
  for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
    if (/^l\.\d+/.test(lines[j])) {
      const before = lines[j].replace(/^l\.\d+\s*/, "").trim();
      const after = lines[j + 1]?.trim() ?? "";
      context = after ? `${before} ⟵ ${after}` : before;
      break;
    }
  }
  if (message === "Emergency stop." || /^(Fatal error|Interruption)/.test(message)) message = message || "TeX stopped";
  return { message, context };
}

export class TexEngine {
  constructor(private assets: TexAssets) {}

  async compile(source: string): Promise<TexResult> {
    const session = new Session(this.assets);
    const memory = new WebAssembly.Memory({ initial: PAGES, maximum: PAGES });
    new Uint8Array(memory.buffer, 0, PAGES * 65536).set(this.assets.core);
    session.setup(source, memory.buffer);
    const wasm = await WebAssembly.instantiate(this.assets.wasm as BufferSource, {
      library: session.imports(),
      env: { memory },
    });
    session.start(wasm.instance.exports as Record<string, any>);
    try {
      await session.finished;
    } catch (e) {
      const log = session.log;
      return { dvi: null, log, error: extractError(log) ?? { message: "TeX engine failed: " + String(e instanceof Error ? e.message : e), context: "" } };
    }
    const log = session.log;
    const dvi = session.output("input.dvi");
    return { dvi: dvi && dvi.length ? dvi : null, log, error: extractError(log) };
  }
}

/** Fast non-cryptographic hash used to namespace SVG ids and cache keys. */
export function hash(str: string): string {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

/** DVI bytes to a raw SVG string (no DOM needed; callers sanitize before inserting it). */
export async function dviToSvg(dvi: Uint8Array): Promise<string> {
  let html = "";
  async function* stream() {
    yield Buffer.from(dvi);
  }
  await dvi2html(stream(), {
    write(chunk: unknown) {
      html += String(chunk);
    },
  });
  // Unique ids so several inlined figures never collide.
  const ids = html.match(/\bid="pgf[^"]*"/g);
  if (ids) {
    const h = hash(html);
    for (const id of [...new Set(ids)].sort((a, b) => b.length - a.length)) {
      const rest = id.replace(/id="pgf(.*)"/, "$1");
      html = html.split("pgf" + rest).join(`pgf${h}${rest}`);
    }
  }
  // Symbols stored in the soft-hyphen slot (\Omega, \otimes) would otherwise vanish.
  return html.split("&#173;").join("&#172;");
}

/** Reads a ustar archive into a name to bytes map. */
export function readTar(data: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  let off = 0;
  while (off + 512 <= data.length) {
    const head = data.subarray(off, off + 512);
    if (head[0] === 0) break;
    const name = dec.decode(head.subarray(0, 100)).replace(/\0.*$/, "").replace(/^\.\//, "");
    const size = parseInt(dec.decode(head.subarray(124, 136)).replace(/\0.*$/, "").trim() || "0", 8);
    const type = String.fromCharCode(head[156]);
    off += 512;
    if ((type === "0" || type === "\0") && name) out.set(name, data.slice(off, off + size));
    off += Math.ceil(size / 512) * 512;
  }
  return out;
}
