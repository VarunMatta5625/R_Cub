import { scan } from "./parse";
import type { TagPair } from "./api";

export interface TagNode {
  name: string;
  path: string;
  count: number;
  children: TagNode[];
}

/** Folds (tag, note) pairs into a nested tree; a parent counts each note once, even if it has several sub-tags. */
export function buildTree(pairs: TagPair[]): TagNode[] {
  const notesAt = new Map<string, Set<string>>();
  for (const { tag, note_id } of pairs) {
    const parts = tag.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join("/");
      if (!notesAt.has(path)) notesAt.set(path, new Set());
      notesAt.get(path)!.add(note_id);
    }
  }
  const nodes = new Map<string, TagNode>();
  const roots: TagNode[] = [];
  for (const path of [...notesAt.keys()].sort((a, b) => a.localeCompare(b))) {
    const i = path.lastIndexOf("/");
    const node: TagNode = { name: path.slice(i + 1), path, count: notesAt.get(path)!.size, children: [] };
    nodes.set(path, node);
    (i < 0 ? roots : nodes.get(path.slice(0, i))!.children).push(node);
  }
  return roots;
}

const isUnder = (tag: string, base: string) => tag === base || tag.startsWith(base + "/");

/** Rewrites every occurrence of `oldTag` (and its sub-tags) to `newTag`; null removes the tag text. */
export function rewriteTags(body: string, oldTag: string, newTag: string | null): string {
  let out = body;
  const hits = scan(body).filter((t) => t.kind === "tag" && isUnder(t.value, oldTag));
  for (const t of hits.reverse()) {
    if (newTag === null) {
      let from = t.from;
      if (from > 0 && /[ \t]/.test(out[from - 1])) from--; // swallow the space before
      out = out.slice(0, from) + out.slice(t.to);
      continue;
    }
    const value = newTag + t.value.slice(oldTag.length);
    out = out.slice(0, t.from) + (/\s/.test(value) ? `#${value}#` : `#${value}`) + out.slice(t.to);
  }
  return out;
}
