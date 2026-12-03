import { describe, expect, it } from "vitest";
import { cutSection, embedSource, findEmbeds, linkTargets, resolveLink, sectionOf } from "./embeds";
import { analyze } from "./parse";

const note = "# Waves\n\nintro\n\n## Speed\n\nv = f λ\n\n```\n# not a heading\n```\n\n### Detail\nmore\n\nEnergy\n------\n\nlast";

describe("embeds", () => {
  it("only takes a line of its own, outside code and mathematics", () => {
    const text = "![[A]]\nsee ![[B]] here\n![[C#D|label]]\n```\n![[E]]\n```\n$$\n![[F]]\n$$\n`![[G]]`";
    expect(findEmbeds(text).map((e) => e.target)).toEqual(["A", "C#D"]);
    const [first] = findEmbeds(text);
    expect(text.slice(first.from, first.to)).toBe("![[A]]");
  });
  it("tries the whole title before reading a heading from it", async () => {
    expect(linkTargets("C# notes")).toEqual([{ title: "C# notes", section: "" }]);
    expect(linkTargets("C# notes#Loops")[1]).toEqual({ title: "C# notes", section: "Loops" });
    const find = async (t: string) => (t === "Note" ? "1" : null);
    expect(await resolveLink("Note#A heading", find)).toEqual({ id: "1", title: "Note", section: "A heading" });
    expect(await resolveLink("Missing", find)).toBeNull();
  });
  it("leaves numbered titles whole", () => {
    expect(linkTargets("Lecture #3")).toHaveLength(1);
    expect(linkTargets("Note#Heading")).toHaveLength(2);
    expect(analyze("# T\nsee [[Lecture #3]]").links).toEqual(["Lecture #3"]);
  });
  it("indexes the note named, so backlinks work with a heading", () => {
    expect(analyze("# T\n![[Waves#Speed]]").links).toEqual(["Waves#Speed", "Waves"]);
  });
  it("ends a section at the next heading of its level or higher", () => {
    const s = sectionOf(note, "speed")!;
    expect(note.slice(s.bodyFrom, s.to)).toContain("### Detail");
    expect(note.slice(s.bodyFrom, s.to)).not.toContain("Energy");
    expect(sectionOf(note, "not a heading")).toBeNull();
    expect(note.slice(sectionOf(note, "Energy")!.bodyFrom)).toBe("\nlast");
  });
  it("leaves out the title or the section heading", () => {
    expect(embedSource(note, "")!.startsWith("\nintro")).toBe(true);
    expect(embedSource(note, "Detail")).not.toContain("### Detail");
    expect(embedSource(note, "nothing")).toBeNull();
  });
  it("does not draw what a section cannot show", () => {
    const body = "![s](att:a.pdf#pages=1-3)\n![[Other]]\n```plot\ny = x\n```\n|||tikz\nDRAW\n|||\n|||\nE \\label{eq:a}\n|||\n```calc\nk = 1\n```\n## S\n![[Kept]]\n## T\n![[Gone]]";
    const out = embedSource(body, "S")!;
    for (const gone of ["a.pdf", "Other", "plot", "DRAW", "Gone"]) expect(out, gone).not.toContain(gone);
    for (const kept of ["eq:a", "k = 1", "![[Kept]]"]) expect(out, kept).toContain(kept);
  });
  it("keeps the marked part and only its footnotes", () => {
    const html = '<p>a<a href="#fn-2">2</a></p>\n<p>CUBSECSTART</p>\n<p>b<a href="#fn-1">1</a></p>\n<p>CUBSECEND</p>\n<section class="footnotes">\n<hr>\n<ol>\n<li id="fn-1" value="1">one</li>\n<li id="fn-2" value="2">two</li>\n</ol>\n</section>\n';
    const part = cutSection(html);
    expect(part).toContain("<p>b");
    expect(part).toContain("one");
    expect(part).not.toContain("two");
    expect(part).not.toContain("<p>a");
  });
});
