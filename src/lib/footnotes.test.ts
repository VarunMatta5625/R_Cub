import { marked } from "marked";
import { describe, expect, it } from "vitest";
import { exportFootnotes, nextFootnoteName, scanFootnotes } from "./footnotes";

const note = "Alpha[^b] beta[^a] again[^b] missing[^zz] `code[^q]` $x[^2]$\n\n[^a]: Second **bold**\n[^b]: First, with link[^a]\n    and a second line\n\nAfter.\n[^lonely]: unused";

describe("footnotes", () => {
  it("numbers by first mention and skips code and math", () => {
    const f = scanFootnotes(note);
    expect(f.refs.map((r) => [r.name, r.number])).toEqual([["b", 1], ["a", 2], ["b", 1], ["zz", 3], ["a", 2]]);
    expect(f.defs.map((d) => [d.name, d.number, d.text])).toEqual([["a", 2, "Second **bold**"], ["b", 1, "First, with link[^a]\nand a second line"], ["lonely", null, "unused"]]);
    expect(note.slice(f.refs[0].from, f.refs[0].to)).toBe("[^b]");
  });
  it("picks a free name", () => {
    expect(nextFootnoteName("a[^1] b[^3] [^1]: x")).toBe("2");
  });
  it("exports an ordered list with links both ways", async () => {
    const { body, finish } = exportFootnotes(note);
    const html = finish(await marked.parse(body, { gfm: true, breaks: true }));
    expect(html).toContain('Alpha<sup class="fn-ref"><a id="fnref-1-1" href="#fn-1">1</a></sup>');
    expect(html).toContain('<a id="fnref-1-2" href="#fn-1">1</a>');
    expect(html).toContain("[^zz]");
    expect(html.indexOf('<li id="fn-1" value="1"><p>First')).toBeGreaterThan(html.indexOf("After."));
    expect(html.indexOf('<li id="fn-2"')).toBeGreaterThan(html.indexOf('<li id="fn-1"'));
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("and a second line");
    expect(html).not.toContain("CUBFN");
  });
  it("leaves a note without footnotes alone", () => {
    expect(exportFootnotes("plain [^x] text").body).toBe("plain [^x] text");
  });
});
