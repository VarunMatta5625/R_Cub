import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { api } from "../lib/api";
import { labelCompletions, latexCompletions } from "./latexComplete";

async function wikiLinks(ctx: CompletionContext): Promise<CompletionResult | null> {
  const m = ctx.matchBefore(/\[\[[^\]\n]*/);
  if (!m) return null;
  const titles = await api.suggestTitles(m.text.slice(2));
  return {
    from: m.from + 2,
    filter: false,
    options: titles.map((t) => ({
      label: t,
      apply: (view, _c, from, to) => {
        const closed = view.state.sliceDoc(to, to + 2) === "]]";
        view.dispatch({
          changes: { from, to: closed ? to + 2 : to, insert: t + "]]" },
          selection: { anchor: from + t.length + 2 },
        });
      },
    })),
  };
}

export function tagCompletions(getTags: () => string[]) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const m = ctx.matchBefore(/#[^\s#]*/);
    if (!m) return null;
    const prev = m.from > 0 ? ctx.state.sliceDoc(m.from - 1, m.from) : " ";
    if (!/\s/.test(prev) || (!ctx.explicit && m.text.length < 2)) return null;
    return { from: m.from + 1, options: getTags().map((t) => ({ label: t, type: "keyword" })), validFor: /^[^\s#]*$/ };
  };
}

export const completions = (getTags: () => string[]): Extension =>
  autocompletion({ override: [wikiLinks, tagCompletions(getTags), labelCompletions, latexCompletions], icons: false, defaultKeymap: true });
