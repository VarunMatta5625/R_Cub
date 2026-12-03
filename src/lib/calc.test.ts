import katex from "katex";
import { beforeAll, describe, expect, it } from "vitest";
import { calculate, findCalcBlocks, loadCalc } from "./calc";

const options = { digits: 4, scientific: false };
beforeAll(() => loadCalc());

/** The TeX of one block, checked to be something KaTeX accepts. */
function run(...blocks: string[]) {
  const out = calculate(blocks, options);
  for (const r of out) expect(() => katex.renderToString(r.tex, { throwOnError: true, displayMode: true, strict: "ignore" })).not.toThrow();
  return out;
}
const one = (src: string) => run(src)[0];
const last = (src: string) => {
  const rows = one(src).tex.split("\n");
  return rows[rows.length - 2];
};

describe("calc blocks", () => {
  it("finds closed calc fences only", () => {
    const text = "a\n```calc\n1 =\n```\n```js\n```calc\n```\n|||\n```calc\n|||\n~~~calc\n2 =\n~~~\n```calc\nopen";
    expect(findCalcBlocks(text).map((b) => b.src)).toEqual(["1 =", "2 ="]);
  });
  it("shows formula, substitution and result", () => {
    const rows = one("u = 3 m/s\na = 9.8 m/s^2\nt = 2 s\nv = u + a*t =").tex.split("\n");
    expect(rows[4]).toBe("v &= u + a \\cdot t \\\\");
    expect(rows[5]).toBe("&= 3\\,\\mathrm{m/s} + 9.8\\,\\mathrm{m/s^{2}} \\cdot 2\\,\\mathrm{s} \\\\");
    expect(rows[6]).toBe("&= 22.6\\,\\mathrm{m/s}");
  });
  it("carries names across blocks and recalculates from the top", () => {
    const [, second] = run("x = 4", "y = x^2 =");
    expect(second.tex).toContain("&= 16");
    expect(second.messages).toEqual([]);
  });
  it("converts units and rejects mismatches", () => {
    expect(last("5 km to miles =")).toContain("3.107\\,\\mathrm{miles}");
    expect(one("1 m + 1 s =").messages).toEqual(["Line 1: Units do not match"]);
    expect(one("x = 2 m\nx to apples =").messages[0]).toContain("is not a unit");
  });
  it("never turns an undefined name into a unit", () => {
    expect(one("d = 3 m/s * t =").messages[0]).toContain("“t” is not defined");
    // and a failed line leaves no stale value behind
    expect(one("a = 1\na = nope\na =").messages).toHaveLength(2);
    expect(one("a = 1\na = a + 1 =").messages).toEqual([]);
  });
  it("reads grams and hours after numbers, gravity and Planck on their own", () => {
    expect(last("3 g + 2 g =")).toContain("5\\,\\mathrm{g}");
    expect(last("5 h to min =")).toContain("300\\,\\mathrm{min}");
    expect(last("W = 2 kg * g =")).toContain("19.61\\,\\mathrm{N}");
    expect(last("E = h * 5e14 Hz =")).toContain("331.3\\,\\mathrm{zJ}");
    expect(last("E = h * 5e14 Hz to J =")).toContain("3.313 \\times 10^{-19}\\,\\mathrm{J}");
    expect(one("90 km/h to m/s =").messages).toEqual([]);
  });
  it("says so when a unit is also a variable", () => {
    const r = one("m = 5 kg\nd = 3 m =");
    expect(r.messages[0]).toContain("read as a unit");
    expect(r.tex).toContain("3\\,\\mathrm{m}");
    const energy = one("m = 5 kg\nv = 2 m/s\nE = 0.5*m*v^2 =");
    expect(energy.tex).toContain("10\\,\\mathrm{J}");
    expect(energy.messages).toEqual([]);
    expect(one("g = 3\nW = 2 kg*g =").messages).toHaveLength(1);
  });
  it("lets a definition replace a constant", () => {
    expect(last("g = 10 m/s^2\n2 s * g =")).toContain("20\\,\\mathrm{m/s}");
  });
  it("follows the precision and notation settings", () => {
    expect(calculate(["1/3 ="], { digits: 2, scientific: false })[0].tex).toContain("0.33");
    expect(calculate(["1500 ="], { digits: 3, scientific: true })[0].tex).toContain("1.50 \\times 10^{3}");
  });
  it("handles functions, comments and odd input", () => {
    expect(last("sin(30 deg) =")).toContain("0.5");
    expect(last("sqrt(16 m^2) =")).toContain("4\\,\\mathrm{m}");
    run("# a heading_ {x}\n\nc_p = 4186 J/(kg K)  # water 50%\nQ = 2 kg * c_p * 3 K =\n-2 =\n(-3)^2 =\n5! =\nR_1 = 4 ohm\n1/R_1 =\n25 degC to K =");
    for (const bad of ['import("x") =', "a = [1, 2] =", '"s" =', "createUnit(1) =", "evaluate(2) =", "x.y =", "x = 1\nx.sin(1) =", "= =", "f(x) = 2 =", "__q0 =", "1 == 1 =", "constructor ="])
      expect(one(bad).messages, bad).not.toHaveLength(0);
  });
});
