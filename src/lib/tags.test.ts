import { expect, it } from "vitest";
import { buildTree, rewriteTags } from "./tags";

it("builds nested tree with distinct counts", () => {
  const tree = buildTree([
    { tag: "a/b", note_id: "1" },
    { tag: "a/c", note_id: "1" },
    { tag: "a", note_id: "2" },
    { tag: "z", note_id: "3" },
  ]);
  expect(tree.map((n) => [n.path, n.count])).toEqual([["a", 2], ["z", 1]]);
  expect(tree[0].children.map((n) => [n.path, n.count])).toEqual([["a/b", 1], ["a/c", 1]]);
});

it("renames a tag and its sub-tags but not lookalikes", () => {
  expect(rewriteTags("x #work y #work/home #worker", "work", "job")).toBe("x #job y #job/home #worker");
  expect(rewriteTags("#a", "a", "multi word")).toBe("#multi word#");
});

it("removes a tag", () => {
  expect(rewriteTags("hello #gone world", "gone", null)).toBe("hello world");
});
