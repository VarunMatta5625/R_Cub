// Calculator blocks: a ```calc fence whose lines are evaluated top to bottom, with units. A line
// ending in `=` shows its working: the formula, the values put into it, then the result. Names carry
// down the whole note.
//
// A unit is only ever read straight after a number (`3 m/s`) or after `to`. A name on its own is
// always a variable or a constant, so a forgotten definition is an error and never silently a unit.
//
// The result is TeX, so the editor, export and print draw it like any other equation. Nothing here
// hands text to math.js to evaluate: lines are parsed, and only the few kinds of node listed in
// `check` are allowed.

import type { MathJsInstance, MathNode, Unit } from "mathjs";

export interface CalcBlock {
  /** The whole fence, opening line to closing line. */
  from: number;
  to: number;
  src: string;
}

const OPEN = /^\s{0,3}(\x60{3,}|~{3,})[ \t]*(\S*)[ \t]*$/;

/** Closed ```calc fences. */
export const findCalcBlocks = (text: string): CalcBlock[] => findFences(text, "calc");

/** Closed code fences of one language, leaving out those inside LaTeX blocks. */
export function findFences(text: string, language: string): CalcBlock[] {
  if (!text.includes(language)) return [];
  const out: CalcBlock[] = [];
  const lines = text.split("\n");
  let offset = 0;
  let open: { mark: string; calc: boolean; from: number; body: string[] } | null = null;
  let tex = false;
  for (const line of lines) {
    const end = offset + line.length;
    if (open) {
      const close = line.trim();
      if (close.startsWith(open.mark) && close === close[0].repeat(close.length)) {
        if (open.calc) out.push({ from: open.from, to: end, src: open.body.join("\n") });
        open = null;
      } else open.body.push(line);
    } else if (/^\s{0,3}\|\|\|[\w-]*[ \t]*$/.test(line)) tex = !tex;
    else if (!tex) {
      const m = OPEN.exec(line);
      if (m) open = { mark: m[1], calc: m[2] === language, from: offset, body: [] };
    }
    offset = end + 1;
  }
  return out;
}

export interface CalcOptions {
  /** Significant figures shown. */
  digits: number;
  /** Show every number in scientific notation. */
  scientific: boolean;
}
export interface CalcResult {
  tex: string;
  /** Errors and warnings, one per line of text. */
  messages: string[];
  /** Every name defined down to the end of this block, for the plots below it. */
  vars: ReadonlyMap<string, unknown>;
}

let math: MathJsInstance | null = null;
let loading: Promise<void> | null = null;
export const calcReady = () => math !== null;
export function loadCalc(): Promise<void> {
  loading ??= import("mathjs").then(({ create, all }) => {
    math = create(all);
  });
  return loading;
}

const FUNCTIONS = new Set(
  "sin cos tan asin acos atan atan2 sinh cosh tanh sqrt cbrt nthRoot abs exp log log10 log2 ln min max mean sum round floor ceil factorial".split(" "),
);

/** [value, unit] of the constants a note can use without defining them; a definition of its own wins. */
const CONSTANTS = new Map<string, [number, string]>(Object.entries({
  pi: [Math.PI, ""],
  e: [Math.E, ""],
  g: [9.80665, "m/s^2"],
  c: [299792458, "m/s"],
  h: [6.62607015e-34, "J s"],
  hbar: [1.054571817e-34, "J s"],
  k: [1.380649e-23, "J/K"],
  k_B: [1.380649e-23, "J/K"],
  G: [6.6743e-11, "m^3/(kg s^2)"],
  q_e: [1.602176634e-19, "C"],
  m_e: [9.1093837015e-31, "kg"],
  m_p: [1.67262192369e-27, "kg"],
  N_A: [6.02214076e23, "mol^-1"],
  R: [8.314462618, "J/(mol K)"],
  epsilon_0: [8.8541878128e-12, "F/m"],
  mu_0: [1.25663706212e-6, "N/A^2"],
  sigma: [5.670374419e-8, "W/(m^2 K^4)"],
} satisfies Record<string, [number, string]>) as [string, [number, string]][]);

// ---- Units written after a number ---------------------------------------------------------------

const NUMBER = /(?<![\w.^])(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/g;
const FACTOR = /^([A-Za-z]+)(\^-?\d+)?/;

/** One unit name with its power at the start of `s`, or null. A function call is not a unit. */
function factor(s: string): { text: string; name: string } | null {
  const m = FACTOR.exec(s);
  if (!m || !math!.Unit.isValuelessUnit(m[1]) || /^[\w(]/.test(s.slice(m[0].length)) && (s[m[0].length] !== "(" || FUNCTIONS.has(m[1]))) return null;
  return { text: m[0], name: m[1] };
}

interface Run {
  text: string;
  /** The names in it, with the sign that joined each to the one before. */
  names: { name: string; join: string }[];
}

/** The longest unit expression at the start of `s`: `m/s^2`, `N m`, `J/(kg K)`. */
function unitRun(s: string): Run | null {
  const first = factor(s);
  if (!first) return null;
  const names = [{ name: first.name, join: "" }];
  let length = first.text.length;
  for (;;) {
    const rest = s.slice(length);
    const join = /^[/* ]/.exec(rest)?.[0];
    if (!join) break;
    const after = rest.slice(1);
    const group = /^\(([^()]*)\)/.exec(after);
    if (group) {
      const parts = group[1].split(/[ *]/);
      const all = parts.map((p) => factor(p));
      if (!all.every((f, i) => f && f.text === parts[i])) break;
      names.push(...all.map((f) => ({ name: f!.name, join })));
      length += 1 + group[0].length;
      continue;
    }
    const next = factor(after);
    if (!next) break;
    names.push({ name: next.name, join });
    length += 1 + next.text.length;
  }
  return { text: s.slice(0, length), names };
}

interface Quantity {
  number: string;
  unit: string;
}

/** Swaps each "number unit" for a name that stands for it, so precedence treats it as one thing. */
function quantities(expr: string, vars: { has(name: string): boolean }, warn: (m: string) => void) {
  const found: Quantity[] = [];
  let out = "";
  let last = 0;
  NUMBER.lastIndex = 0;
  for (const m of expr.matchAll(NUMBER)) {
    if (m.index < last) continue;
    const after = m.index + m[0].length;
    const space = /^[ \t]*/.exec(expr.slice(after))![0];
    const run = unitRun(expr.slice(after + space.length));
    if (!run) continue;
    // `3 m/s` is plainly a speed; `3 m` or `2 kg*g` could have meant a variable or constant.
    for (const { name, join } of run.names) {
      if ((run.names.length === 1 && vars.has(name)) || (join === "*" && (vars.has(name) || CONSTANTS.has(name))))
        warn(`“${name}” next to a number is read as a unit; to multiply by ${vars.has(name) ? "your variable" : "the constant"}, write ` + (join ? `" * ${name}" with spaces` : `"*${name}"`));
    }
    out += expr.slice(last, m.index) + `__q${found.length}`;
    found.push({ number: m[0], unit: run.text });
    last = after + space.length + run.text.length;
  }
  return { expr: out + expr.slice(last), found };
}

// ---- Expressions for plots ----------------------------------------------------------------------

/** The engine itself; `loadCalc` must have finished. */
export const engine = () => math!;
export const isFunctionName = (name: string) => FUNCTIONS.has(name);
export const isConstant = (name: string) => CONSTANTS.has(name);
export function constantValue(name: string): unknown {
  const [value, unit] = CONSTANTS.get(name)!;
  return unit ? math!.unit(value, unit) : value;
}

export interface Expression {
  /** The names it refers to. */
  uses: string[];
  /** The numbers written with a unit, to be put in the scope under these names. */
  quantities: [name: string, number: number, unit: string][];
  run(scope: Map<string, unknown>): unknown;
}

/** One expression, read and checked exactly as a calculator line is. Constants count as known. */
export function compileExpression(source: string, known: { has(name: string): boolean }, warn: (m: string) => void): Expression {
  const { expr, found } = quantities(source, known, warn);
  const node = math!.parse(expr);
  check(node, (s) => /^__q\d+$/.test(s) || known.has(s) || CONSTANTS.has(s));
  const uses = new Set<string>();
  node.traverse((n) => {
    const { type, name } = n as unknown as { type: string; name: string };
    if (type === "SymbolNode" && !FUNCTIONS.has(name) && !/^__q\d+$/.test(name)) uses.add(name);
  });
  const compiled = node.compile();
  return { uses: [...uses], quantities: found.map((q, i) => [`__q${i}`, Number(q.number), q.unit]), run: (scope) => compiled.evaluate(scope) };
}

/** The unit a value would be shown in. */
export const shownUnit = (value: unknown) => formatted(value, { digits: 6, scientific: false })[1];

// ---- TeX ----------------------------------------------------------------------------------------

const GREEK = new Set(
  "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega".split(" "),
);
const word = (w: string) => (GREEK.has(w) ? "\\" + w : w === "hbar" ? "\\hbar" : w.length > 1 ? `\\mathit{${w}}` : w);

export function nameTex(name: string): string {
  const m = /^([A-Za-z]+?)(?:_(\w+)|(\d+))?$/.exec(name);
  if (!m) return `\\mathit{${name.replace(/_/g, "\\_")}}`;
  const sub = m[2] ?? m[3];
  return sub ? `${word(m[1])}_{${GREEK.has(sub) ? "\\" + sub : sub.replace(/_/g, "\\_")}}` : word(m[1]);
}

export function numberTex(s: string): string {
  if (s === "Infinity" || s === "-Infinity") return s.startsWith("-") ? "-\\infty" : "\\infty";
  const m = /^(-?[\d.]+)[eE]\+?(-?\d+)$/.exec(s);
  if (!m) return s;
  return m[2] === "0" ? m[1] : `${m[1]} \\times 10^{${m[2]}}`;
}

export function unitTex(unit: string): string {
  const body = unit
    .trim()
    .replace(/\s*\/\s*/g, "/")
    .replace(/\^(-?\d+)/g, "^{$1}")
    .replace(/\s*\*\s*|\s+/g, "\\,")
    .replace(/\bdegC\b/g, "{}^{\\circ}C")
    .replace(/\bdegF\b/g, "{}^{\\circ}F")
    .replace(/\bdeg\b/g, "{}^{\\circ}")
    .replace(/ohm\b/g, "\\Omega ")
    .replace(/\bu(?=(?:m|s|g|A|F|H|V|W|J|N|C|T|mol|L)\b)/g, "\\mu ");
  return `\\mathrm{${body}}`;
}

const quantityTex = (number: string, unit: string) => (unit ? `${numberTex(number)}\\,${unitTex(unit)}` : numberTex(number));

function formatted(value: unknown, o: CalcOptions): [number: string, unit: string] {
  const s = math!.format(value, o.scientific ? { notation: "exponential", precision: o.digits } : { precision: o.digits, lowerExp: -4, upperExp: 6 });
  const m = /^(-?(?:Infinity|NaN|[\d.]+(?:e[+-]?\d+)?))(?:\s+(.+))?$/.exec(s);
  return m ? [m[1], m[2] ?? ""] : [s, ""];
}
const valueTex = (value: unknown, o: CalcOptions) => quantityTex(...formatted(value, o));

/** Only arithmetic: numbers, names, the usual operators and the listed functions. */
function check(node: MathNode, known: (name: string) => boolean) {
  const n = node as unknown as { type: string; value?: unknown; name: string; op: string; fn: { type?: string; name?: string }; args: MathNode[]; content: MathNode };
  if (n.type === "ConstantNode" && typeof n.value === "number") return;
  if (n.type === "SymbolNode") {
    if (!known(n.name)) throw new Error(`“${n.name}” is not defined (a unit goes straight after a number)`);
    return;
  }
  if (n.type === "ParenthesisNode") return check(n.content, known);
  if (n.type === "OperatorNode" && ["+", "-", "*", "/", "^", "%", "!"].includes(n.op)) return n.args.forEach((a) => check(a, known));
  if (n.type === "FunctionNode" && n.fn.type === "SymbolNode" && n.fn.name) {
    if (!FUNCTIONS.has(n.fn.name)) throw new Error(`There is no function “${n.fn.name}”`);
    return n.args.forEach((a) => check(a, known));
  }
  throw new Error("Only arithmetic is allowed here");
}

/** A parsed expression as TeX; `symbol` says how each name is written. */
function nodeTex(node: MathNode, symbol: (name: string, tight: boolean) => string, substituted: boolean, tight = false): string {
  const n = node as unknown as { type: string; value: number; name: string; op: string; fn: { name: string } & string; implicit?: boolean; args: MathNode[]; content: MathNode };
  const sub = (a: MathNode, t = false) => nodeTex(a, symbol, substituted, t);
  const bare = (a: MathNode) => sub((a as unknown as { type: string; content: MathNode }).type === "ParenthesisNode" ? (a as unknown as { content: MathNode }).content : a);
  switch (n.type) {
    case "ConstantNode":
      return numberTex(String(n.value));
    case "SymbolNode":
      return symbol(n.name, tight);
    case "ParenthesisNode":
      return `\\left(${sub(n.content)}\\right)`;
    case "FunctionNode": {
      const name = n.fn.name;
      if (name === "sqrt") return `\\sqrt{${bare(n.args[0])}}`;
      if (name === "abs") return `\\left|${bare(n.args[0])}\\right|`;
      const op = ["sin", "cos", "tan", "sinh", "cosh", "tanh", "exp", "log", "ln", "min", "max"].includes(name) ? "\\" + name : `\\operatorname{${name}}`;
      return `${op}\\left(${n.args.map((a) => sub(a)).join(", ")}\\right)`;
    }
    default: {
      const [a, b] = n.args;
      if (n.args.length === 1) return n.op === "!" ? sub(a, true) + "!" : n.op + sub(a, true);
      if (n.op === "/") return `\\frac{${bare(a)}}{${bare(b)}}`;
      if (n.op === "^") return `{${sub(a, true)}}^{${bare(b)}}`;
      if (n.op === "*") return `${sub(a)}${n.implicit && !substituted ? " \\, " : " \\cdot "}${sub(b)}`;
      return `${sub(a)} ${n.op === "%" ? "\\bmod" : n.op} ${sub(b)}`;
    }
  }
}

const textTex = (s: string) => `\\text{${s.replace(/[\\{}$&#^_%~]/g, " ")}}`;
const wrong = (source: string) => `&\\textcolor{#d92d20}{${textTex(source)}}`;

/** One line of a block as aligned rows; defines the name it assigns. */
function line(source: string, vars: Map<string, unknown>, o: CalcOptions, warn: (m: string) => void): string[] {
  const comment = /^\s*#\s?(.*)$/.exec(source);
  if (comment) return ["&" + textTex(comment[1])];
  const [, code, note] = /^(.*?)(?:\s+#\s?(.*))?$/.exec(source.trim())!;
  const show = /=\s*$/.test(code);
  let body = code.replace(/=\s*$/, "").trim();
  const assign = /^([A-Za-z]\w*)\s*=(?!=)\s*(.*)$/.exec(body);
  const name = assign?.[1];
  if (assign) body = assign[2];
  if (!body || body.includes("=")) throw new Error(body ? "Only one “=” can define a name" : "Nothing to work out");
  const conversion = /^(.*\S)\s+to\s+(.+)$/.exec(body);
  if (conversion) body = conversion[1];
  const { expr, found } = quantities(body, vars, warn);
  const node = math!.parse(expr);
  check(node, (s) => /^__q\d+$/.test(s) || vars.has(s) || CONSTANTS.has(s));
  const scope = new Map<string, unknown>();
  let uses = false;
  node.traverse((n) => {
    const s = (n as unknown as { type: string; name: string }).type === "SymbolNode" ? (n as unknown as { name: string }).name : null;
    if (s === null || scope.has(s) || FUNCTIONS.has(s)) return;
    const q = /^__q(\d+)$/.exec(s);
    if (q) scope.set(s, math!.unit(Number(found[+q[1]].number), found[+q[1]].unit));
    else {
      uses ||= s !== "pi" && s !== "e";
      const constant = CONSTANTS.get(s)!;
      scope.set(s, vars.has(s) ? vars.get(s) : constant[1] ? math!.unit(constant[0], constant[1]) : constant[0]);
    }
  });
  let value: unknown = node.compile().evaluate(scope);
  let target = "";
  if (conversion) {
    target = conversion[2].trim();
    const run = unitRun(target);
    if (!run || run.text !== target) throw new Error(`“${target}” is not a unit`);
    value = (value as Unit).to?.(target);
    if (value === undefined) throw new Error("Only a quantity with a unit can be converted");
  }
  if (typeof value === "function") throw new Error("Not a value");
  if (name) vars.set(name, value);

  const written = (s: string) => {
    const q = /^__q(\d+)$/.exec(s);
    return q ? quantityTex(found[+q[1]].number, found[+q[1]].unit) : null;
  };
  const formula = nodeTex(node, (s) => written(s) ?? (s === "pi" ? "\\pi" : s === "e" ? "e" : nameTex(s)), false);
  const remark = note ? ` \\quad ${textTex(note)}` : "";
  if (!show) return [(name ? `${nameTex(name)} &= ` : "& ") + formula + (target ? ` \\to ${unitTex(target)}` : "") + remark];
  const substituted = nodeTex(
    node,
    (s, tight) => {
      const given = written(s);
      if (given) return tight ? `\\left(${given}\\right)` : given;
      if (s === "pi" || s === "e") return s === "pi" ? "\\pi" : "e";
      const [number, unit] = formatted(scope.get(s), o);
      const tex = quantityTex(number, unit);
      return number.startsWith("-") || (tight && (unit || /e/.test(number))) ? `\\left(${tex}\\right)` : tex;
    },
    true,
  );
  const result = valueTex(value, o);
  const steps = uses && substituted !== formula ? [substituted] : [];
  if ((steps[0] ?? formula) !== result) steps.push(result);
  const head = name ? nameTex(name) : formula;
  if (name && formula !== result) steps.unshift(formula);
  if (!steps.length) steps.push(result);
  const rows = steps.map((s, i) => (i === 0 ? `${head} &= ${s}` : `&= ${s}`));
  rows[rows.length - 1] += remark;
  return rows;
}

/** Works out the blocks of one note in order. `loadCalc` must have finished. */
export function calculate(blocks: string[], options: CalcOptions): CalcResult[] {
  const vars = new Map<string, unknown>();
  return blocks.map((src) => {
    const rows: string[] = [];
    const messages: string[] = [];
    src.split("\n").forEach((source, i) => {
      if (!source.trim()) {
        if (rows.length) rows[rows.length - 1] += " \\\\[6pt]";
        return;
      }
      const warn = (m: string) => messages.push(`Line ${i + 1}: ${m}`);
      try {
        rows.push(...line(source, vars, options, warn));
      } catch (e) {
        // A line that failed must not leave an older value of its name for the lines below.
        const name = /^\s*([A-Za-z]\w*)\s*=(?!=)\s*[^\s=]/.exec(source)?.[1];
        if (name) vars.delete(name);
        warn(e instanceof Error ? e.message : String(e));
        rows.push(wrong(source.trim()));
      }
    });
    const tex = rows.map((r, i) => (i === rows.length - 1 ? r.replace(/ \\\\\[6pt\]$/, "") : /\\\\\[6pt\]$/.test(r) ? r : r + " \\\\")).join("\n");
    return { tex: rows.length ? `\\begin{aligned}\n${tex}\n\\end{aligned}` : "\\text{Empty calculation}", messages, vars: new Map(vars) };
  });
}
