import { describe, expect, it } from "vitest";
import { hitTest, mergeLines, shapesFor, type Marks, type Projection } from "./marks";

// A 100 x 200 page shown at twice its size; PDF y grows upwards.
const view: Projection = { scale: 2, convertToViewportPoint: (x, y) => [x * 2, (200 - y) * 2] };
const marks: Marks = [
  ["h", { page: 1, kind: "highlight", color: "#ffd60a", rects: [[10, 180, 50, 190]], at: 1 }],
  ["b", { page: 1, kind: "box", color: "#007aff", rects: [[10, 10, 90, 90]], at: 2 }],
  ["a", { page: 1, kind: "arrow", color: "#ff3b30", from: [0, 100], to: [100, 100], at: 3 }],
  ["x", { page: 2, kind: "underline", color: "#34c759", rects: [[0, 0, 10, 10]], at: 4 }],
];

describe("annotation geometry", () => {
  const shapes = shapesFor(marks, 1, view);

  it("projects only the page's marks into screen space", () => {
    expect(shapes.map((s) => s.id)).toEqual(["h", "b", "a", "a"]);
    expect(shapes[0]).toMatchObject({ x: 20, y: 20, w: 80, h: 20 });
  });

  it("finds the mark under the pointer", () => {
    expect(hitTest(shapes, 60, 30)).toBe("h");
    expect(hitTest(shapes, 100, 202)).toBe("a");
    expect(hitTest(shapes, 20, 300)).toBe("b");
    expect(hitTest(shapes, 100, 300)).toBeNull(); // inside a box, away from its edges
    expect(hitTest(shapes, 190, 20)).toBeNull();
  });

  it("joins selection pieces by line but keeps columns apart", () => {
    const merged = mergeLines([
      [0, 0, 40, 10],
      [42, 1, 80, 10],
      [300, 0, 340, 10],
      [0, 14, 20, 24],
      [5, 14, 5, 24],
    ]);
    expect(merged).toEqual([
      [0, 0, 80, 10],
      [300, 0, 340, 10],
      [0, 14, 20, 24],
    ]);
  });
});
