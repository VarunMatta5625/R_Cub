// iA Writer "Syntax Control": colour nouns, verbs, adjectives, adverbs and conjunctions.
// Analysis runs per paragraph and is cached by paragraph text, so typing only re-tags the edited paragraph.

import { syntaxTree } from "@codemirror/language";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import type { Extension, Range } from "@codemirror/state";
import { maskLatex } from "../lib/ext";

type Nlp = (text: string) => { json: (o: unknown) => { terms: { text: string; offset: { start: number; length: number }; tags: string[] }[] }[] };

interface Span {
  from: number;
  to: number;
  cls: string;
}

const CACHE_LIMIT = 400;

function classOf(tags: string[]): string | null {
  const has = (t: string) => tags.includes(t);
  if (has("Adverb")) return "pos-adverb";
  if (has("Adjective")) return "pos-adjective";
  if (has("Conjunction")) return "pos-conjunction";
  if (has("Verb")) return "pos-verb";
  if (has("Noun") && !has("Pronoun")) return "pos-noun";
  return null;
}

/** Same-length copy with markdown punctuation and URLs blanked so the tagger sees prose. */
function mask(text: string): string {
  return maskLatex(text).replace(/https?:\/\/\S+|!?\[\[[^\]]*\]\]|<[:;+^,?=!]|[:;+^,?=!]>(?:<[yorpubcgnk][123]?>)?|[`*_~#>|\[\]()]/g, (m) => " ".repeat(m.length));
}

export function posHighlight(nlp: Nlp): Extension {
  const cache = new Map<string, Span[]>();

  const analyse = (text: string): Span[] => {
    let spans = cache.get(text);
    if (spans) return spans;
    spans = [];
    for (const sentence of nlp(mask(text)).json({ offset: true })) {
      for (const t of sentence.terms) {
        const cls = classOf(t.tags);
        if (cls && t.offset.length > 0) spans.push({ from: t.offset.start, to: t.offset.start + t.offset.length, cls });
      }
    }
    if (cache.size > CACHE_LIMIT) cache.clear();
    cache.set(text, spans);
    return spans;
  };

  const inCode = (view: EditorView, pos: number) => {
    for (let n: { name: string; parent: unknown } | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent as typeof n) {
      if (n.name === "FencedCode" || n.name === "CodeBlock") return true;
    }
    return false;
  };

  const marks = new Map<string, Decoration>();
  const mark = (cls: string) => marks.get(cls) ?? (marks.set(cls, Decoration.mark({ class: cls })), marks.get(cls)!);

  const build = (view: EditorView): DecorationSet => {
    const { doc } = view.state;
    const out: Range<Decoration>[] = [];
    const done = new Set<number>();
    for (const r of view.visibleRanges) {
      let n = doc.lineAt(r.from).number;
      const end = doc.lineAt(r.to).number;
      while (n <= end) {
        // gather one paragraph (consecutive non-blank lines)
        let s = n;
        while (s > 1 && doc.line(s - 1).text.trim()) s--;
        let e = n;
        while (e < doc.lines && doc.line(e + 1).text.trim()) e++;
        n = Math.max(e, n) + 1;
        if (done.has(s) || !doc.line(s).text.trim()) continue;
        done.add(s);
        const from = doc.line(s).from;
        const to = doc.line(e).to;
        if (inCode(view, from)) continue;
        const text = doc.sliceString(from, to);
        if (text.length > 4000) continue;
        for (const sp of analyse(text)) out.push(mark(sp.cls).range(from + sp.from, from + sp.to));
      }
    }
    return Decoration.set(out, true);
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
      }
    },
    { decorations: (v) => v.decorations },
  );
}
