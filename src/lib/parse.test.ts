import { describe, expect, it } from "vitest";
import { analyze, countWords, plainText, scan } from "./parse";

const tags = (s: string) => scan(s).filter((t) => t.kind === "tag").map((t) => t.value);

describe("tags", () => {
  it("finds simple and nested tags", () => {
    expect(tags("Hello #one and #Two/Three here")).toEqual(["one", "two/three"]);
  });
  it("ignores headings, numbers, urls and mid-word hashes", () => {
    expect(tags("# Heading\n## Sub\nissue #42 see https://x.com/#anchor a#b")).toEqual([]);
  });
  it("trims trailing punctuation", () => {
    expect(tags("is it #done? yes #ok.")).toEqual(["done", "ok"]);
  });
  it("supports multi-word and closing-hash tags", () => {
    expect(tags("#my long tag# and #solo#")).toEqual(["my long tag", "solo"]);
    expect(tags("#foo bar #baz")).toEqual(["foo", "baz"]);
  });
  it("skips code fences and inline code", () => {
    expect(tags("```\n#no\n```\n`#nope` #yes")).toEqual(["yes"]);
  });
  it("reports ranges", () => {
    const [t] = scan("ab #cd");
    expect([t.from, t.to]).toEqual([3, 6]);
  });
});

describe("links", () => {
  it("extracts wiki links and aliases, ignoring code", () => {
    const l = scan("see [[Apple pie]] and [[Other|alias]] `[[no]]`").filter((t) => t.kind === "link");
    expect(l.map((t) => t.value)).toEqual(["Apple pie", "Other"]);
  });
});

describe("plain text", () => {
  it("keeps a sized image's alt text but not its width", () => {
    expect(plainText("see ![cat|200](att:a.png) here")).toBe("see cat here");
    expect(analyze("![|300](att:a.png)").hasImages).toBe(true);
  });

  it("drops image and link targets and wiki brackets", () => {
    expect(plainText("a ![alt](att:x.png) b [site](http://u) [[Note|alias]] [[Other]]")).toBe("a alt b site alias Other");
  });
  it("counts visible words only", () => {
    expect(countWords("Hello real app #smoke and [[x]]\n![](att:e920b1a4-3f1a-43cc.png)")).toBe(6);
  });
});

describe("analyze", () => {
  it("derives title, snippet without tags, and flags", () => {
    const m = analyze("# My **Title**\n\n#a/b\nFirst line [x](y) with #tag text.\n- [ ] do it\n![](att:1.png)");
    expect(m.title).toBe("My Title");
    expect(m.tags).toEqual(["a/b", "tag"]);
    expect(m.snippet).toBe("First line x with text. do it");
    expect(m.hasTodo).toBe(true);
    expect(m.hasImages).toBe(true);
  });
  it("ignores todos in fences and handles empty", () => {
    expect(analyze("t\n```\n- [ ] x\n```").hasTodo).toBe(false);
    expect(analyze("  \n").title).toBe("Untitled");
    expect(analyze("- [x] done").hasTodo).toBe(false);
  });
});
