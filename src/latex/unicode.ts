// The bundled TeX knows only the OT1 Computer Modern fonts and no input encoding, so non-ASCII
// characters are rewritten to the TeX commands that produce them.

const ACCENT: Record<string, string> = {
  "\u0300": "\\\`", "\u0301": "\\'", "\u0302": "\\^", "\u0303": "\\~", "\u0308": '\\"', "\u0307": "\\.",
  "\u0304": "\\=", "\u0306": "\\u ", "\u030c": "\\v ", "\u030a": "\\r ", "\u0327": "\\c ", "\u030b": "\\H ",
};

const SYMBOL: Record<string, string> = {
  "ß": "{\\ss}", "æ": "{\\ae}", "Æ": "{\\AE}", "œ": "{\\oe}", "Œ": "{\\OE}", "ø": "{\\o}", "Ø": "{\\O}",
  "å": "{\\aa}", "Å": "{\\AA}", "ł": "{\\l}", "Ł": "{\\L}", "ı": "{\\i}", "ȷ": "{\\j}",
  "–": "--", "—": "---", "‘": "\`", "’": "'", "“": "\`\`", "”": "''", "„": ",,", "«": "<<", "»": ">>",
  "…": "\\ldots{}", "•": "\\ensuremath{\\bullet}", "·": "\\ensuremath{\\cdot}", "°": "\\ensuremath{^\\circ}",
  "±": "\\ensuremath{\\pm}", "×": "\\ensuremath{\\times}", "÷": "\\ensuremath{\\div}", "−": "\\ensuremath{-}",
  "≤": "\\ensuremath{\\leq}", "≥": "\\ensuremath{\\geq}", "≠": "\\ensuremath{\\neq}", "≈": "\\ensuremath{\\approx}",
  "∞": "\\ensuremath{\\infty}", "∑": "\\ensuremath{\\sum}", "∏": "\\ensuremath{\\prod}", "∫": "\\ensuremath{\\int}",
  "√": "\\ensuremath{\\surd}", "∈": "\\ensuremath{\\in}", "∉": "\\ensuremath{\\notin}", "∪": "\\ensuremath{\\cup}",
  "∩": "\\ensuremath{\\cap}", "⊂": "\\ensuremath{\\subset}", "⊆": "\\ensuremath{\\subseteq}", "∀": "\\ensuremath{\\forall}",
  "∃": "\\ensuremath{\\exists}", "∅": "\\ensuremath{\\emptyset}", "∂": "\\ensuremath{\\partial}", "∇": "\\ensuremath{\\nabla}",
  "→": "\\ensuremath{\\rightarrow}", "←": "\\ensuremath{\\leftarrow}", "↔": "\\ensuremath{\\leftrightarrow}",
  "⇒": "\\ensuremath{\\Rightarrow}", "⇐": "\\ensuremath{\\Leftarrow}", "⇔": "\\ensuremath{\\Leftrightarrow}",
  "↑": "\\ensuremath{\\uparrow}", "↓": "\\ensuremath{\\downarrow}", "↦": "\\ensuremath{\\mapsto}",
  "∧": "\\ensuremath{\\wedge}", "∨": "\\ensuremath{\\vee}", "¬": "\\ensuremath{\\neg}", "∘": "\\ensuremath{\\circ}",
  "†": "\\dag{}", "‡": "\\ddag{}", "§": "\\S{}", "¶": "\\P{}", "©": "\\copyright{}", "£": "\\pounds{}",
  "¿": "?\`", "¡": "!\`", "\u00a0": "~", "\u2009": "\\,", "\u202f": "\\,",
};
const GREEK = "αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ";
const GREEK_CMD = [
  "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "o",
  "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
  "A", "B", "Gamma", "Delta", "E", "Z", "H", "Theta", "I", "K", "Lambda", "M", "N", "Xi", "O", "Pi", "P", "Sigma", "T",
  "Upsilon", "Phi", "X", "Psi", "Omega",
];
for (let i = 0; i < GREEK.length; i++) {
  const c = GREEK_CMD[i];
  SYMBOL[GREEK[i]] = c.length === 1 ? "\\ensuremath{" + c + "}" : "\\ensuremath{\\" + c + "}";
}

const MARK = "\u0000";

/** Rewrites non-ASCII characters; unknown ones become "?" so TeX never sees raw bytes. */
export function texSafe(src: string): string {
  if (!/[^\u0000-\u007f]/.test(src)) return src;
  let out = "";
  for (const ch of src.normalize("NFD")) {
    if (ch.charCodeAt(0) < 128) out += ch;
    else if (ACCENT[ch]) out += MARK + ch; // the accent belongs to the base letter before it
    else out += SYMBOL[ch] ?? SYMBOL[ch.normalize("NFC")] ?? "?";
  }
  // NFD yields "<base><accent>"; the loop above stored "<base>" then MARK+accent. Rewrite to "{\'<base>}".
  return out
    .replace(/([a-zA-Z])\u0000([\u0300-\u036f])/g, (_m, base: string, mark: string) => {
      const b = base === "i" || base === "j" ? "\\" + base + " " : base;
      return "{" + ACCENT[mark] + b + "}";
    })
    .replace(/\u0000[\u0300-\u036f]/g, "");
}
