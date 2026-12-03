import { describe, expect, it } from "vitest";
import { calloutHtml, parseCallout } from "./callouts";

describe("callouts", () => {
  it("reads type, title and fold sign", () => {
    const c = parseCallout("> [!Warning]- Hot surface")!;
    expect([c.type, c.style, c.fold, c.title]).toEqual(["warning", "warning", "-", "Hot surface"]);
    expect("> [!Warning]- Hot surface".slice(c.markerFrom, c.markerTo)).toBe("[!Warning]- ");
    expect(parseCallout("> [!lemma]")).toMatchObject({ type: "lemma", style: "note", title: "" });
  });
  it("leaves ordinary quotes and links alone", () => {
    expect(parseCallout("> [see] this")).toBeNull();
    expect(parseCallout("[!note] no quote")).toBeNull();
    expect(calloutHtml("<blockquote>\n<p>plain</p>\n</blockquote>")).toBe("<blockquote>\n<p>plain</p>\n</blockquote>");
  });
  it("rewrites exported quotes", () => {
    expect(calloutHtml("<blockquote>\n<p>[!theorem]+ <strong>Euler</strong><br>body</p>\n</blockquote>")).toBe(
      '<blockquote class="callout callout-theorem">\n<p class="callout-title"><strong>Euler</strong></p>\n<p>body</p>\n</blockquote>',
    );
    expect(calloutHtml("<blockquote>\n<p>[!tip]</p>\n</blockquote>")).toBe('<blockquote class="callout callout-tip">\n<p class="callout-title">Tip</p>\n</blockquote>');
  });
});
