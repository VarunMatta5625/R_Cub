import { describe, expect, it } from "vitest";
import { formatPages, parsePages, parsePdfRef, pdfTitle, pdfUrl } from "./pdfEmbed";

describe("page lists", () => {
  it("reads ranges and non-consecutive pages in the order written", () => {
    expect(parsePages("2, 5-7,2")).toEqual([2, 5, 6, 7]);
    expect(parsePages("9,3-1")).toEqual([9, 3, 2, 1]);
    expect(parsePages("0, x, 4-, 3")).toEqual([3]);
    expect(parsePages("8-99999999", 10)).toEqual([8, 9, 10]);
  });
  it("writes them back compactly", () => {
    expect(formatPages([2, 5, 6, 7, 9, 10])).toBe("2,5-7,9,10");
    expect(formatPages(parsePages("5,4,1-3"))).toBe("5,4,1-3");
  });
});

describe("references", () => {
  it("round-trips", () => {
    const url = "att:ab-1.pdf#pages=2,5-7&view=wrap-left&w=320";
    expect(parsePdfRef(url)).toEqual({ name: "ab-1.pdf", pages: [2, 5, 6, 7], view: "wrap-left", width: 320, page: null });
    expect(pdfUrl(parsePdfRef(url)!)).toBe(url);
    expect(pdfUrl({ name: "a.pdf", view: "full", pages: null })).toBe("att:a.pdf");
    expect(parsePdfRef("att:a.pdf.enc#page=4")?.page).toBe(4);
  });
  it("ignores other attachments and bad values", () => {
    expect(parsePdfRef("att:a.png")).toBeNull();
    expect(parsePdfRef("https://x.org/a.pdf")).toBeNull();
    expect(parsePdfRef("att:a.pdf#view=nope&w=5&page=-1")).toMatchObject({ view: "full", width: null, page: null });
  });
  it("makes safe titles", () => {
    expect(pdfTitle("Lecture 3.PDF")).toBe("Lecture 3");
    expect(pdfTitle("a[b].pdf")).not.toMatch(/[[\]]/);
    expect(pdfTitle("[].pdf")).toBe("PDF");
  });
});
