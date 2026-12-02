import katex from "katex";
import "katex/contrib/mhchem";
import { describe, expect, it } from "vitest";
import { BUILTIN_TEMPLATES } from "./builtinTemplates";
import { nodeEngine } from "./nodeAssets";
import { compileSnippet } from "./pipeline";
import { classify, stripMathDelimiters } from "./prep";

/** Every template must render without an error, the same way the editor would render it. */
describe("built-in templates", () => {
  const engine = nodeEngine();
  it("have unique ids and no empty bodies", () => {
    const ids = BUILTIN_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of BUILTIN_TEMPLATES) expect(t.body.trim().length).toBeGreaterThan(0);
  });
  for (const t of BUILTIN_TEMPLATES) {
    it(t.group + ": " + t.name, async () => {
      const route = classify(t.body, t.info);
      if (route === "math") {
        try {
          katex.renderToString(stripMathDelimiters(t.body), { displayMode: true, throwOnError: true, strict: "ignore" });
          return;
        } catch {
          /* fall through to TeX, as the editor does */
        }
      }
      const r = await compileSnippet(engine, t.body, route === "math" ? { math: true } : {});
      if (!r.ok) throw new Error(r.message + " | " + r.context);
      expect(r.svg).toContain("<svg");
    }, 60000);
  }
});
