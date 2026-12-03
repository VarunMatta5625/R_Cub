import { describe, expect, it } from "vitest";
import { numberEquations, refText } from "../latex/equations";
import { figureHtml, findCaptions } from "./captions";

const note = "Intro \\ref{fig:b} and \\eqref{eq:a}\n\n![](att:a.png)\n^ Plain\n\n![x|300](att:b.png)\n^ Speed of $v(t)$ \\label{fig:b}\n\n$$x=1 \\label{eq:a}$$\n\n![](att:c.png)\n^ Third \\label{fig:c}\n";

describe("captions", () => {
  it("finds captions under lone pictures only", () => {
    expect(findCaptions(note).map((c) => [c.text, c.label?.name])).toEqual([["Plain", undefined], ["Speed of $v(t)$", "fig:b"], ["Third", "fig:c"]]);
    expect(findCaptions("text ![](att:a.png)\n^ no\n\n^ no\n![p](att:d.pdf#page=2)\n^ no\n```\n![](att:a.png)\n^ no\n```")).toEqual([]);
  });
  it("makes exported figures", () => {
    expect(figureHtml('<p><img src="a" alt=""><br>^ Figure 1: x</p>')).toBe('<figure><img src="a" alt=""><figcaption>Figure 1: x</figcaption></figure>');
  });
  it("numbers labelled figures apart from equations", () => {
    const e = numberEquations(note);
    expect([e.labels.get("fig:b")!.number, e.labels.get("fig:c")!.number, e.labels.get("eq:a")!.number]).toEqual(["1", "2", "1"]);
    expect(refText(e.labels.get("fig:b"), false)).toBe("1");
    expect(e.labels.get("fig:b")!.figure).toBe("Speed of $v(t)$");
    expect(note.slice(e.labels.get("fig:b")!.from)).toMatch(/^\^ Speed/);
  });
});
