// Syntax Cub adds on top of markdown, scanned with plain functions so the editor, the search index
// and exports all read a note the same way:
//   |||            LaTeX block (fenced like code); "|||tikz" etc. forces the engine
//   $x$  $$x$$     inline / display math
//   $$ ... $$      multi-line display math
//   <:text:><y>    highlight; <;text;><r> text colour; <+text+> underline; <^text^> superscript;
//                  <,text,> subscript; <?text?> spoiler; <=text=> keycap; <!text!> small caps

export interface LatexSpan {
  kind: "block" | "display" | "inline";
  from: number;
  to: number;
  /** Source passed to the renderer (delimiters removed). */
  src: string;
  /** Text after the opening ||| (a hint such as "tikz"). */
  info: string;
  /** False for a ||| block that never closes; those stay plain text. */
  closed: boolean;
  /** Spans whole lines, so it can render as a block widget. */
  block: boolean;
}

const CODE_FENCE = /^\s{0,3}(\x60{3,}|~{3,})/;
const LATEX_OPEN = /^\s{0,3}\|\|\|([\w-]*)[ \t]*$/;
const LATEX_CLOSE = /^\s{0,3}\|\|\|[ \t]*$/;

function maskCode(line: string, fill = " "): string {
  return line.replace(/(\x60+)(?:(?!\1)[\s\S])*?\1/g, (m) => fill.repeat(m.length));
}

/** Stands for inline math or code while format marks are matched: ordinary text that is never a delimiter. */
const OPAQUE = "\x01";

/** Inline math on one line: [from, to, src, display] relative to the line. */
function inlineMath(line: string): { from: number; to: number; src: string; display: boolean }[] {
  const out: { from: number; to: number; src: string; display: boolean }[] = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c !== "$") continue;
    if (line[i + 1] === "$") {
      const end = line.indexOf("$$", i + 2);
      if (end > i + 2 && line.slice(i + 2, end).trim()) {
        out.push({ from: i, to: end + 2, src: line.slice(i + 2, end), display: true });
        i = end + 1;
      }
      continue;
    }
    // Opening $ is followed by a non-space; closing $ follows a non-space and is not followed by a digit.
    if (!line[i + 1] || /\s/.test(line[i + 1])) continue;
    for (let j = i + 1; j < line.length; j++) {
      if (line[j] === "\\") {
        j++;
        continue;
      }
      if (line[j] !== "$") continue;
      if (!/\s/.test(line[j - 1]) && !/\d/.test(line[j + 1] ?? "") && line[j + 1] !== "$") {
        out.push({ from: i, to: j + 1, src: line.slice(i + 1, j), display: false });
        i = j;
      }
      break;
    }
  }
  return out;
}

export function scanLatex(text: string): LatexSpan[] {
  if (!text.includes("$") && !text.includes("|||")) return [];
  const out: LatexSpan[] = [];
  const lines = text.split("\n");
  let offset = 0;
  let code: string | null = null;
  let open: { from: number; info: string; bodyFrom: number } | null = null;
  let dollars: { from: number; bodyFrom: number } | null = null;

  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    const start = offset;
    const end = start + line.length;
    offset = end + 1;

    if (open) {
      if (LATEX_CLOSE.test(line)) {
        out.push({ kind: "block", from: open.from, to: end, src: text.slice(open.bodyFrom, Math.max(open.bodyFrom, start - 1)), info: open.info, closed: true, block: true });
        open = null;
      }
      continue;
    }
    if (dollars) {
      const close = line.indexOf("$$");
      if (close >= 0 && line.slice(close + 2).trim() === "") {
        out.push({ kind: "display", from: dollars.from, to: end, src: text.slice(dollars.bodyFrom, start + close), info: "", closed: true, block: true });
        dollars = null;
      }
      continue;
    }
    if (code) {
      const m = CODE_FENCE.exec(line);
      if (m && m[1][0] === code[0] && m[1].length >= code.length && line.trim() === m[1]) code = null;
      continue;
    }
    const fence = CODE_FENCE.exec(line);
    if (fence) {
      code = fence[1];
      continue;
    }
    const o = LATEX_OPEN.exec(line);
    if (o) {
      open = { from: start, info: o[1], bodyFrom: end + 1 };
      continue;
    }
    // A line that starts a multi-line $$ block.
    const lead = /^\s{0,3}\$\$/.exec(line);
    if (lead && line.indexOf("$$", lead[0].length) < 0) {
      dollars = { from: start, bodyFrom: start + lead[0].length };
      continue;
    }
    if (!line.includes("$")) continue;
    for (const m of inlineMath(maskCode(line))) {
      const whole = m.display && m.from === line.search(/\S/) && m.to === line.trimEnd().length;
      out.push({
        kind: m.display ? "display" : "inline",
        from: start + m.from,
        to: start + m.to,
        src: line.slice(m.from + (m.display ? 2 : 1), m.to - (m.display ? 2 : 1)),
        info: "",
        closed: true,
        block: whole,
      });
    }
  }
  // Unclosed ||| and $$ blocks stay plain text, but are reported so the editor can style them.
  if (open) out.push({ kind: "block", from: open.from, to: text.length, src: "", info: open.info, closed: false, block: true });
  if (dollars) out.push({ kind: "display", from: dollars.from, to: text.length, src: "", info: "", closed: false, block: true });
  return out.sort((a, b) => a.from - b.from);
}

/** The text with LaTeX replaced by spaces (newlines kept), so other scanners ignore it. */
export function maskLatex(text: string, blocksOnly = false): string {
  const spans = scanLatex(text).filter((s) => s.closed && (!blocksOnly || s.block));
  if (!spans.length) return text;
  let out = "";
  let last = 0;
  for (const s of spans) {
    out += text.slice(last, s.from) + text.slice(s.from, s.to).replace(/[^\n]/g, " ");
    last = s.to;
  }
  return out + text.slice(last);
}

// ---- format marks -------------------------------------------------------------------------

export type FormatMark = ":" | ";" | "+" | "^" | "," | "?" | "=" | "!";

export const FORMAT_NAMES: Record<FormatMark, string> = {
  ":": "highlight",
  ";": "colour",
  "+": "underline",
  "^": "superscript",
  ",": "subscript",
  "?": "spoiler",
  "=": "keycap",
  "!": "small caps",
};

/** Colour letters: y yellow, o orange, r red, p pink, u purple, b blue, c cyan, g green, n brown, k gray. */
export const COLOR_LETTERS = "yorpubcgnk";
export const COLOR_NAMES: Record<string, string> = {
  y: "yellow", o: "orange", r: "red", p: "pink", u: "purple", b: "blue", c: "cyan", g: "green", n: "brown", k: "gray",
};
/** Shades: 1 light, 2 normal (default), 3 dark. */
export const DEFAULT_COLOR: Partial<Record<FormatMark, string>> = { ":": "y", ";": "r" };
const TAKES_COLOR = new Set<FormatMark>([":", ";", "+"]);

export interface FormatSpan {
  mark: FormatMark;
  from: number;
  to: number;
  /** Range of the opening "<:" and of the closing ":>" plus colour tag. */
  open: [number, number];
  close: [number, number];
  /** Normalised class suffix such as "y2", or "" when the mark takes no colour. */
  color: string;
}

const MARKS: FormatMark[] = [":", ";", "+", "^", ",", "?", "=", "!"];

function formatRegex(mark: FormatMark): RegExp {
  const m = "\\" + mark;
  // <: body :>  with optional <y> or <y2> directly after; body has no line break and does not start or end with a space.
  return new RegExp("<" + m + "(?=\\S)([^\\n]*?\\S)" + m + ">(?:<([" + COLOR_LETTERS + "])([123])?>)?", "g");
}
const REGEXES = new Map(MARKS.map((m) => [m, formatRegex(m)]));

/** Format marks outside code and LaTeX. Each mark type is matched independently so they nest. */
export function scanFormats(text: string, latex?: LatexSpan[]): FormatSpan[] {
  if (!text.includes("<")) return [];
  const spans = latex ?? scanLatex(text);
  const masked = maskCodeAndLatex(text, spans);
  const out: FormatSpan[] = [];
  for (const mark of MARKS) {
    const re = REGEXES.get(mark)!;
    re.lastIndex = 0;
    for (let m: RegExpExecArray | null; (m = re.exec(masked)); ) {
      const from = m.index;
      const to = from + m[0].length;
      const bodyEnd = from + 2 + m[1].length;
      const letter = m[2];
      if (letter && !TAKES_COLOR.has(mark)) {
        // "<^x^><y>": the <y> is not ours; end the span at the closing mark.
        out.push({ mark, from, to: bodyEnd + 2, open: [from, from + 2], close: [bodyEnd, bodyEnd + 2], color: "" });
        re.lastIndex = bodyEnd + 2;
        continue;
      }
      const base = letter ?? DEFAULT_COLOR[mark];
      const color = TAKES_COLOR.has(mark) && base ? base + (letter ? (m[3] ?? "2") : "2") : "";
      out.push({ mark, from, to, open: [from, from + 2], close: [bodyEnd, to], color });
    }
  }
  return out.sort((a, b) => a.from - b.from || b.to - a.to);
}

export function maskCodeAndLatex(text: string, spans: LatexSpan[]): string {
  // Built from pieces and joined once: this runs on every keystroke, and a long note has many formulas.
  const parts: string[] = [];
  let last = 0;
  // Inline math and code are still content: "<?$x$?>" is a spoiler of a formula. Blocks are not.
  for (const s of spans) {
    if (!s.closed || s.from < last) continue;
    parts.push(text.slice(last, s.from), text.slice(s.from, s.to).replace(/[^\n]/g, s.block ? " " : OPAQUE));
    last = s.to;
  }
  parts.push(text.slice(last));
  // Code fences and inline code.
  let fence: string | null = null;
  const blank = (line: string) => " ".repeat(line.length);
  return parts
    .join("")
    .split("\n")
    .map((line) => {
      const f = CODE_FENCE.exec(line);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        return blank(line);
      }
      if (f) {
        fence = f[1];
        return blank(line);
      }
      return line.includes("\x60") ? maskCode(line, OPAQUE) : line;
    })
    .join("\n");
}

/** Removes format delimiters, keeping the text inside; for titles, snippets and the search index. */
export function stripFormats(text: string): string {
  const spans = scanFormats(text);
  if (!spans.length) return text;
  const cut: [number, number][] = [];
  for (const s of spans) cut.push(s.open, s.close);
  cut.sort((a, b) => a[0] - b[0]);
  let out = "";
  let last = 0;
  for (const [a, b] of cut) {
    if (a < last) continue;
    out += text.slice(last, a);
    last = b;
  }
  return out + text.slice(last);
}

// ---- Image references ------------------------------------------------------------------------

/** An image's alt text may end in a width in pixels: `![photo|300](att:x.png)`. */
export function splitAlt(alt: string): { text: string; width?: number } {
  const m = /^([\s\S]*)\|(\d{2,4})$/.exec(alt);
  return m ? { text: m[1], width: Number(m[2]) } : { text: alt };
}

/** The alt text with its width replaced (or removed when `width` is null). */
export function withWidth(alt: string, width: number | null): string {
  const { text } = splitAlt(alt);
  return width ? `${text}|${Math.min(4000, Math.max(24, Math.round(width)))}` : text;
}

export interface ImageRef {
  /** Range of the alt text, inside the brackets. */
  alt: [number, number];
  /** Range of the URL, inside the parentheses. */
  url: [number, number];
  /** End of the whole `![...](...)`. */
  to: number;
}

/** Locates the parts of the image reference that starts at `from` in `text`. */
export function imageRefAt(text: string, from: number): ImageRef | null {
  const m = /^!\[([^\]\n]*)\]\(([^)\s\n]*)[^)\n]*\)/.exec(text.slice(from, from + 4000));
  if (!m) return null;
  const altFrom = from + 2;
  const urlFrom = altFrom + m[1].length + 2;
  return { alt: [altFrom, altFrom + m[1].length], url: [urlFrom, urlFrom + m[2].length], to: from + m[0].length };
}
