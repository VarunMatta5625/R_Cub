import { describe, expect, it } from "vitest";
import { maskLatex, scanFormats, scanLatex, stripFormats, imageRefAt, splitAlt, withWidth } from "./ext";
import { analyze, scan } from "./parse";

const src = (t: string) => scanLatex(t).map((s) => ({ k: s.kind, s: s.src, c: s.closed, b: s.block, i: s.info }));

describe("scanLatex", () => {
  it("finds a ||| block", () => {
    const t = "intro\n|||\n\\frac{a}{b}\n|||\nafter";
    expect(src(t)).toEqual([{ k: "block", s: "\\frac{a}{b}", c: true, b: true, i: "" }]);
    const s = scanLatex(t)[0];
    expect(t.slice(s.from, s.to)).toBe("|||\n\\frac{a}{b}\n|||");
  });
  it("keeps the info word", () => {
    expect(src("|||tikz\n\\draw (0,0)--(1,1);\n|||")[0].i).toBe("tikz");
  });
  it("leaves an unclosed block flagged", () => {
    expect(src("|||\nx")).toEqual([{ k: "block", s: "", c: false, b: true, i: "" }]);
  });
  it("is not confused by a table or by pipes in prose", () => {
    expect(src("| a | b |\n|---|---|\n| 1 | 2 |")).toEqual([]);
    expect(src("a || b and |x| = 3")).toEqual([]);
  });
  it("ignores ||| inside a code fence and the reverse", () => {
    expect(src("\x60\x60\x60\n|||\nx\n|||\n\x60\x60\x60")).toEqual([]);
    expect(src("|||\n\x60\x60\x60\nx\n|||").length).toBe(1);
  });
  it("matches inline math", () => {
    expect(src("so $x^2$ and $y_i$ here")).toEqual([
      { k: "inline", s: "x^2", c: true, b: false, i: "" },
      { k: "inline", s: "y_i", c: true, b: false, i: "" },
    ]);
  });
  it("does not treat prices as math", () => {
    expect(src("it costs $5 and then $10")).toEqual([]);
    expect(src("between $5 and $ 10")).toEqual([]);
    expect(src("US$5")).toEqual([]);
  });
  it("respects escapes and code spans", () => {
    expect(src("a \\$x\\$ b")).toEqual([]);
    expect(src("use \x60$x$\x60 here")).toEqual([]);
  });
  it("handles display math forms", () => {
    expect(src("$$x=1$$")).toEqual([{ k: "display", s: "x=1", c: true, b: true, i: "" }]);
    expect(src("text $$x=1$$ text")[0].b).toBe(false);
    expect(src("$$\na=b\n$$")).toEqual([{ k: "display", s: "\na=b\n", c: true, b: true, i: "" }]);
  });
  it("closing $ before a digit is not a closer", () => {
    expect(src("$a$1")).toEqual([]);
  });
  it("masks without changing offsets", () => {
    const t = "a $x$ b\n|||\n#tag [[link]]\n|||\nc";
    const m = maskLatex(t);
    expect(m.length).toBe(t.length);
    expect(m).not.toContain("tag");
    expect(m.split("\n").length).toBe(t.split("\n").length);
  });
});

describe("scanFormats", () => {
  const f = (t: string) => scanFormats(t).map((s) => ({ m: s.mark, c: s.color, t: t.slice(s.open[1], s.close[0]) }));
  it("highlight with colour and shade", () => {
    expect(f("a <:marked:><y> b")).toEqual([{ m: ":", c: "y2", t: "marked" }]);
    expect(f("<:x:><g1> <:y:><b3>")).toEqual([
      { m: ":", c: "g1", t: "x" },
      { m: ":", c: "b3", t: "y" },
    ]);
  });
  it("defaults the colour", () => {
    expect(f("<:x:>")[0].c).toBe("y2");
    expect(f("<;x;>")[0].c).toBe("r2");
  });
  it("text colour and the rest", () => {
    expect(f("<;red;><r> <+u+> <^2^> <,i,> <?s?> <=K=> <!c!>").map((s) => s.m)).toEqual([";", "+", "^", ",", "?", "=", "!"]);
  });
  it("nests different marks", () => {
    const r = f("<;<:both:><y>;><r>");
    expect(r.map((s) => s.m).sort()).toEqual([":", ";"]);
  });
  it("ignores code and latex", () => {
    expect(f("\x60<:x:>\x60")).toEqual([]);
    expect(f("$<:x:>$")).toEqual([]);
    expect(f("\x60\x60\x60\n<:x:>\n\x60\x60\x60")).toEqual([]);
  });
  it("wraps math and code, at either edge or both", () => {
    expect(f("<?$E=mc^2$?>").map((s) => s.t)).toEqual(["$E=mc^2$"]);
    expect(f("<?root is $x$?>").map((s) => s.t)).toEqual(["root is $x$"]);
    expect(f("<:$x$ is the root:><b>").map((s) => s.t)).toEqual(["$x$ is the root"]);
    expect(f("<?$a$ and $b$?>")).toHaveLength(1);
    expect(f("<=\x60ctrl\x60=>").map((s) => s.t)).toEqual(["\x60ctrl\x60"]);
  });
  it("needs a body without edge spaces", () => {
    expect(f("<: x :>")).toEqual([]);
    expect(f("<::>")).toEqual([]);
  });
  it("a colour tag on a mark that takes none is left alone", () => {
    expect(f("<^2^><y>")).toEqual([{ m: "^", c: "", t: "2" }]);
  });
  it("strips delimiters", () => {
    expect(stripFormats("a <:b:><y> c <^2^>")).toBe("a b c 2");
  });
});

describe("integration with the note index", () => {
  it("ignores tags and links inside LaTeX", () => {
    const body = "# T\n#real\n|||\n#fake [[nope]]\n|||\n$#also$";
    expect(scan(body).map((t) => t.value)).toEqual(["real"]);
  });
  it("keeps inline math but not blocks in snippet and search text", () => {
    const m = analyze("# Title\nSee $\\alpha+\\beta$ now <:hot:><r>");
    expect(m.snippet).toBe("See $\\alpha+\\beta$ now hot");
    expect(m.plain).toContain("alpha");
    expect(m.plain).toContain("hot");
    expect(m.plain).not.toContain("<:");
  });
  it("drops LaTeX blocks from the snippet and search text", () => {
    const m = analyze("# T\nbefore\n|||\n\\frac{secret}{x}\n|||\nafter");
    expect(m.snippet).toBe("before after");
    expect(m.plain).not.toContain("secret");
  });
  it("keeps math in the title", () => {
    expect(analyze("# Area of $x$\n").title).toBe("Area of $x$");
  });
});

describe("image size in alt text", () => {
  it("splits and sets a width", () => {
    expect(splitAlt("photo|300")).toEqual({ text: "photo", width: 300 });
    expect(splitAlt("|120")).toEqual({ text: "", width: 120 });
    expect(splitAlt("a|b")).toEqual({ text: "a|b" });
    expect(splitAlt("v1|2")).toEqual({ text: "v1|2" });
    expect(withWidth("photo", 300.4)).toBe("photo|300");
    expect(withWidth("photo|300", 80)).toBe("photo|80");
    expect(withWidth("photo|300", null)).toBe("photo");
    expect(withWidth("", 99999)).toBe("|4000");
  });
  it("finds the alt and url ranges of a reference", () => {
    const t = "intro\n![cat|200](att:abc.png)\nmore";
    const at = t.indexOf("![");
    const r = imageRefAt(t, at)!;
    expect(t.slice(...r.alt)).toBe("cat|200");
    expect(t.slice(...r.url)).toBe("att:abc.png");
    expect(t.slice(at, r.to)).toBe("![cat|200](att:abc.png)");
    expect(imageRefAt(t, 0)).toBeNull();
  });
  it("keeps a title out of the url", () => {
    const t = '![a](att:x.png "title")';
    const r = imageRefAt(t, 0)!;
    expect(t.slice(...r.url)).toBe("att:x.png");
    expect(r.to).toBe(t.length);
  });
});
