import { expect, it } from "vitest";
import { blockLines, sentenceAt } from "./sentences";

const pick = (t: string, o: number) => { const [a, b] = sentenceAt(t, o); return t.slice(a, b); };

it("picks the sentence under the cursor", () => {
  const t = "First one. Second sentence here! Third?";
  expect(pick(t, 2)).toBe("First one.");
  expect(pick(t, 15)).toBe("Second sentence here!");
  expect(pick(t, t.length)).toBe("Third?");
});
it("cursor at sentence end stays on that sentence", () => {
  expect(pick("Hello there. Next one.", 12)).toBe("Hello there.");
});
it("does not split on abbreviations", () => {
  expect(pick("Ask Dr. Smith now. Then go.", 8)).toBe("Ask Dr. Smith now.");
});
it("finds block boundaries", () => {
  const lines = ["# Title", "para a", "para b", "", "- item", "- item2"];
  expect(blockLines(lines, 0)).toEqual([0, 0]);
  expect(blockLines(lines, 2)).toEqual([1, 2]);
  expect(blockLines(lines, 4)).toEqual([4, 4]);
});
