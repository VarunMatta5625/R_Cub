// Web Worker hosting the TeX engine. Assets load on the first job, then the engine is reused.

import { readTar, TexEngine } from "./engine";
import { compileSnippet, type TexOutcome } from "./pipeline";
import type { TexOptions } from "./prep";

export interface TexJob {
  id: number;
  src: string;
  opts: TexOptions;
}
export interface TexReply {
  id: number;
  outcome: TexOutcome;
}

async function gunzip(buf: ArrayBuffer): Promise<Uint8Array> {
  const raw = new Uint8Array(buf);
  // Some servers (Vite's dev server) already undo the gzip transfer encoding for .gz files.
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw;
  if (typeof DecompressionStream !== "undefined") {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { gunzipSync } = await import("fflate");
  return gunzipSync(raw);
}

async function asset(name: string): Promise<Uint8Array> {
  const res = await fetch("/tex/" + name);
  if (!res.ok) throw new Error(`missing TeX asset ${name} (${res.status})`);
  return gunzip(await res.arrayBuffer());
}

let engine: Promise<TexEngine> | null = null;
function load(): Promise<TexEngine> {
  engine ??= Promise.all([asset("tex.wasm.gz"), asset("core.dump.gz"), asset("tex_files.tar.gz")]).then(
    ([wasm, core, tar]) => new TexEngine({ wasm, core, files: readTar(tar) }),
  );
  engine.catch(() => (engine = null)); // allow a retry after a failed load
  return engine;
}

self.onmessage = async (e: MessageEvent<TexJob>) => {
  const { id, src, opts } = e.data;
  let outcome: TexOutcome;
  try {
    outcome = await compileSnippet(await load(), src, opts);
  } catch (err) {
    outcome = { ok: false, message: String(err instanceof Error ? err.message : err), context: "" };
  }
  (self as unknown as Worker).postMessage({ id, outcome } satisfies TexReply);
};
