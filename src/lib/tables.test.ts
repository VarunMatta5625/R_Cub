import { describe, expect, it } from "vitest";
import { deleteColumn, deleteRow, findTables, insertColumn, insertRow, moveColumn, moveRow, setAlign, setCell, writeTable } from "./tables";

const source = "| a | b |\n| :-- | --: |\n| 1 | x \\| y |\n| $|z|$ |  |";
const only = () => findTables(source)[0];

describe("tables", () => {
  it("finds tables outside code and mathematics", () => {
    const text = "intro\n\n" + source + "\n\nafter\n```\n| a |\n| - |\n```\n$$\n| a |\n| - |\n$$\n| not a table |\n";
    const found = findTables(text);
    expect(found).toHaveLength(1);
    expect(text.slice(found[0].from, found[0].to)).toBe(source);
    expect(found[0].align).toEqual(["left", "right"]);
    expect(found[0].rows[1]).toEqual(["1", "x | y"]);
  });
  it("keeps cells beyond the header rather than dropping them", () => {
    expect(findTables("| h |\n| - |\n| 1 | 2 |")[0].rows).toEqual([["h", ""], ["1", "2"]]);
  });
  it("writes escaped pipes back exactly", () => {
    const t = findTables("| h |\n| - |\n| \\| \\\\| |")[0];
    expect(t.rows[1][0]).toBe("| \\|");
    expect(writeTable(t).split("\n")[2]).toBe("| \\| \\\\| |");
  });
  it("leaves pipes inside mathematics alone", () => {
    const t = only();
    expect(t.rows[2]).toEqual(["$|z|$", ""]);
    const typed = writeTable(setCell(setCell(t, 1, 0, "$P(A|B)$ | $\\|v\\|$"), 2, 1, "$|x|$"));
    expect(typed).toContain("$P(A|B)$ \\| $\\|v\\|$");
    expect(findTables(typed)[0].rows[1][0]).toBe("$P(A|B)$ | $\\|v\\|$");
    expect(findTables(typed)[0].rows[2]).toEqual(["$|z|$", "$|x|$"]);
  });
  it("changes rows and columns, keeping the header first", () => {
    const t = only();
    expect(insertRow(t, 0).rows[1]).toEqual(["", ""]);
    expect(deleteRow(t, 0)).toBe(t);
    expect(moveRow(t, 1, -1)).toBe(t);
    expect(moveRow(t, 1, 1).rows[2][0]).toBe("1");
    expect(insertColumn(t, 1).rows[0]).toEqual(["a", "", "b"]);
    expect(moveColumn(t, 0, 1)).toMatchObject({ align: ["right", "left"] });
    expect(deleteColumn(deleteColumn(t, 0), 0).rows[0]).toEqual(["b"]);
    expect(writeTable(setAlign(setCell(t, 0, 0, "long header"), 0, "center")).split("\n").slice(0, 2)).toEqual(["| long header | b      |", "| :---------: | -----: |"]);
  });
});
