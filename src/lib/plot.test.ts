import { beforeAll, describe, expect, it } from "vitest";
import { calculate, loadCalc } from "./calc";
import { buildPlot, curvePath, drawing, findPlotBlocks, fitRange, niceStep, plotState, plotSvg, withValues } from "./plot";

beforeAll(() => loadCalc());
const at = (src: string, values: Record<string, number> = {}, x = 2) => buildPlot(src).sample(values, x, x + 1, 2).map((s) => s[0]);

describe("plot blocks", () => {
  it("finds plot fences, not LaTeX plot blocks", () => {
    expect(findPlotBlocks("|||plot\n```plot\n|||\n```plot\ny = x\n```").map((b) => b.src)).toEqual(["y = x"]);
  });
  it("reads sliders, ranges and curves", () => {
    const p = buildPlot("A = slider(0, 5, 2)  # height\nk = 2*A\ny = k * x\ny2 = 3\nx: 0 .. 4");
    expect(p.errors).toEqual([]);
    expect(p.sliders).toEqual([{ name: "A", min: 0, max: 5, start: 2, step: 0.02, unit: "" }]);
    expect(p.curves).toEqual(["y", "y2"]);
    expect(p.axis).toMatchObject({ name: "x", min: 0, max: 4 });
    expect(at("A = slider(0, 5, 2)\ny = A*x")).toEqual([4]);
    expect(at("A = slider(0, 5, 2)\ny = A*x", { A: 3 })).toEqual([6]);
  });
  it("carries units through, on any axis name", () => {
    const p = buildPlot("v = slider(0 m/s, 20, 10)\ns = v*t - 0.5*g*t^2\nt: 0 .. 3 s");
    expect(p.errors).toEqual([]);
    expect(p.curves).toEqual(["s"]);
    expect(p.yUnit).toBe("m");
    expect(p.sample({}, 1, 2, 2)[0][0]).toBeCloseTo(10 - 0.5 * 9.80665);
    const km = buildPlot("y = 2 m/s * t\nt: 0 .. 5000 s");
    expect(km.sample({}, 1000, 2000, 2)[0].map((v) => v * (km.yUnit === "km" ? 1000 : 1))).toEqual([2000, 4000]);
    expect(buildPlot("y = 3 m + 2 m/s * t\nt: 0 s .. 4").sample({}, 1, 2, 2)[0]).toEqual([5, 7]);
    const warm = buildPlot("y = T + 0 K\nT: 0 degC .. 100");
    expect(warm.errors).toEqual([]);
  });
  it("reports mistakes by line and keeps the rest", () => {
    expect(buildPlot("y = x + 1 m\nt: 0 .. 1 s\ny = t + 1 m").errors.length).toBeGreaterThan(0);
    const p = buildPlot("y = q*x\ny2 = x\nA = slider(5, 1)");
    expect(p.errors.join()).toContain("Line 1");
    expect(p.errors.join()).toContain("Line 3");
    expect(p.curves).toEqual(["y2"]);
    expect(buildPlot("y = x m\ny2 = x s\nx: 0 .. 1").errors.length).toBeGreaterThan(0);
    for (const bad of ['y = import("x")', "y = x.sin(1)", "y = [1, 2]", "sin = x", "y = evaluate(2)", ""])
      expect(buildPlot(bad).errors, bad).not.toHaveLength(0);
  });
  it("keeps a y range with units in the same unit as its curves", () => {
    const src = "A = slider(0.02 m, 0.2 m, 0.12 m)\ny = A*cos(t * 1 Hz)\nt: 0 s .. 6 s\n";
    const p = buildPlot(src + "y: -0.2 m .. 0.2 m");
    expect(p.errors).toEqual([]);
    expect(p.yUnit).toBe("m");
    expect(p.yRange).toEqual([-0.2, 0.2]);
    expect(p.sample({}, 0, 1, 2)[0][0]).toBeCloseTo(0.12);
    const mm = buildPlot(src + "y: -200 mm .. 0.2 m");
    expect(mm.yUnit).toBe("mm");
    expect(mm.yRange).toEqual([-200, 200]);
    expect(mm.sample({}, 0, 1, 2)[0][0]).toBeCloseTo(120);
    // Bare numbers are read in the unit the curve is shown in.
    expect(buildPlot(src + "y: -200 .. 200").yRange).toEqual([-200, 200]);
    for (const bad of [src + "y: 0 s .. 1 s", "y = x\ny: 0 m .. 1 m"]) {
      const q = buildPlot(bad);
      expect(q.errors.join(), bad).toContain("y range");
      expect(q.yRange, bad).toBeNull();
    }
  });
  it("uses calculator names, which its own definitions replace", () => {
    const [{ vars }] = calculate(["m = 2 kg\nk = 8"], { digits: 4, scientific: false });
    const p = buildPlot("y = k*x", vars);
    expect(p.externals).toEqual(["k"]);
    expect(p.sample({}, 1, 2, 2)[0]).toEqual([8, 16]);
    expect(buildPlot("k = slider(0, 1, 1)\ny = k*x", vars).sample({}, 1, 2, 2)[0]).toEqual([1, 2]);
  });
  it("leaves gaps where there is no value and does not join across an asymptote", () => {
    const [ys] = buildPlot("y = sqrt(x)\nx: -1 .. 1").sample({}, -1, 1, 5);
    expect(ys.map(Number.isFinite)).toEqual([false, false, true, true, true]);
    expect(curvePath([1, 9, -9, -1], { x0: 0, x1: 1, y0: -10, y1: 10 }).match(/M/g)).toHaveLength(2);
    expect(curvePath([NaN, 1, NaN], { x0: 0, x1: 1, y0: 0, y1: 2 })).toContain("h0.1");
  });
  it("fits the vertical range without being flattened by spikes", () => {
    const wave = Array.from({ length: 1000 }, (_, i) => Math.sin(i / 20));
    expect(fitRange([[...wave, 1e6]])[1]).toBeLessThan(10);
    expect(fitRange([[3, 3]])[0]).toBeLessThan(3);
    expect(fitRange([[NaN]])).toEqual([-1, 1]);
    expect(niceStep(5, 200)).toBe(0.02);
  });
  it("widens but never shrinks the range while a slider moves", () => {
    const src = "A = slider(0, 10, 1)\ny = A*sin(x)";
    const p = buildPlot(src);
    const s = plotState(src);
    const first = drawing(p, s).range.y1;
    s.values.A = 4;
    expect(drawing(p, s).range.y1).toBeGreaterThan(first);
    s.values.A = 1;
    expect(drawing(p, s).range.y1).toBeGreaterThan(first);
  });
  it("draws escaped labels and saves slider positions back", () => {
    const p = buildPlot("y = x\nxlabel: <b> & co");
    expect(plotSvg(p, [[0, 1]], { x0: 0, x1: 1, y0: 0, y1: 1 })).toContain("&lt;b&gt; &amp; co");
    expect(withValues("A = slider(0, 5, 1)  # a\nB = slider(1 kg, 9)\ny = x", { A: 2.5, B: 3 })).toBe("A = slider(0, 5, 2.5)  # a\nB = slider(1 kg, 9, 3)\ny = x");
    expect(withValues("m = slider(0, 5 kg, 1 kg, 0.5)", { m: 2 })).toBe("m = slider(0, 5 kg, 2 kg, 0.5)");
    expect(withValues("A = slider(0, 2*pi, 1)", { A: 3 })).toBe("A = slider(0, 2*pi, 3)");
  });
});
