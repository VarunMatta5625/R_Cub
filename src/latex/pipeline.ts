// Snippet in, SVG or a readable error out. Environment-agnostic: runs in the worker and under Node.

import { dviToSvg, type TexEngine } from "./engine";
import { buildTexSource, hasContent, type TexOptions } from "./prep";

export type TexOutcome = { ok: true; svg: string } | { ok: false; message: string; context: string };

export async function compileSnippet(engine: TexEngine, src: string, opts: TexOptions = {}): Promise<TexOutcome> {
  if (!hasContent(src)) return { ok: false, message: "Nothing to render", context: "" };
  const r = await engine.compile(buildTexSource(src, opts));
  if (r.error) return { ok: false, message: r.error.message, context: r.error.context };
  if (!r.dvi) return { ok: false, message: "TeX produced no output", context: "" };
  try {
    return { ok: true, svg: await dviToSvg(r.dvi) };
  } catch (e) {
    return { ok: false, message: "Could not convert TeX output: " + String(e instanceof Error ? e.message : e), context: "" };
  }
}
