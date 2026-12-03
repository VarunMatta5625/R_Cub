import { ask } from "@tauri-apps/plugin-dialog";
import { Archive, CheckSquare, ChevronDown, ChevronRight, FileText, Hash, Layers, Lock, Settings, Tag, Trash2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { flushAll } from "../editor/registry";
import { api, type ViewKind } from "../lib/api";
import { analyze } from "../lib/parse";
import { buildTree, rewriteTags, type TagNode } from "../lib/tags";
import { useApp } from "../store";
import { showMenuAt } from "./ContextMenu";

async function rewriteAll(tag: string, to: string | null) {
  const app = useApp.getState();
  await flushAll();
  const rows = await api.bodiesForTag(tag);
  for (const [id, body] of rows) {
    const next = rewriteTags(body, tag, to);
    if (next === body) continue;
    await api.save(id, next, analyze(next));
    app.bumpReload(id);
  }
  if (app.view === "tag" && app.tag && (app.tag === tag || app.tag.startsWith(tag + "/"))) app.setView("notes");
  await app.refresh();
  app.notify(`${rows.length} note${rows.length === 1 ? "" : "s"} updated`);
}

function TagRow({ node, depth }: { node: TagNode; depth: number }) {
  const view = useApp((s) => s.view);
  const tag = useApp((s) => s.tag);
  const setView = useApp((s) => s.setView);
  const [open, setOpen] = useState(true);
  const selected = view === "tag" && tag === node.path;
  return (
    <>
      <div
        className={"side-item" + (selected ? " selected" : "")}
        style={{ paddingLeft: 12 + depth * 14 }}
        onClick={() => setView("tag", node.path)}
        onContextMenu={(e) =>
          showMenuAt(e, [
            {
              label: "Rename Tag…",
              onClick: () =>
                useApp.getState().set({
                  modal: {
                    type: "prompt",
                    title: "Rename tag",
                    label: "New name (use / for nesting)",
                    initial: node.path,
                    confirm: "Rename",
                    onSubmit: (v) => void rewriteAll(node.path, v.trim().replace(/^#/, "").replace(/\/+$/, "")).catch((err) => useApp.getState().notify(String(err))),
                  },
                }),
            },
            {
              label: "Delete Tag…",
              danger: true,
              onClick: async () => {
                if (await ask(`Remove #${node.path} from ${node.count} note(s)? The notes are kept.`, { kind: "warning", title: "Delete tag" })) {
                  await rewriteAll(node.path, null);
                }
              },
            },
          ])
        }
      >
        <span
          className="chev"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          {node.children.length ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
        </span>
        <Hash size={13} className="side-icon" />
        <span className="side-label">{node.name}</span>
        <span className="side-count">{node.count}</span>
      </div>
      {open && node.children.map((c) => <TagRow key={c.path} node={c} depth={depth + 1} />)}
    </>
  );
}

function Item({ kind, icon, label, count }: { kind: ViewKind; icon: ReactNode; label: string; count?: number }) {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  return (
    <div className={"side-item" + (view === kind ? " selected" : "")} onClick={() => setView(kind)}>
      <span className="chev" />
      <span className="side-icon">{icon}</span>
      <span className="side-label">{label}</span>
      {!!count && <span className="side-count">{count}</span>}
    </div>
  );
}

export function Sidebar() {
  const counts = useApp((s) => s.counts);
  const pairs = useApp((s) => s.tagPairs);
  const due = useApp((s) => s.reviewDue);
  const tree = useMemo(() => buildTree(pairs), [pairs]);
  return (
    <aside className="sidebar">
      <div className="drag-strip" data-tauri-drag-region />
      <div className="side-scroll">
        <Item kind="notes" icon={<FileText size={15} />} label="Notes" count={counts.notes} />
        <Item kind="todo" icon={<CheckSquare size={15} />} label="Todo" count={counts.todo} />
        <Item kind="untagged" icon={<Tag size={15} />} label="Untagged" count={counts.untagged} />
        {due !== null && (
          <div className="side-item" title="Review flashcards (⌥⌘R)" onClick={() => useApp.getState().set({ modal: { type: "review" } })}>
            <span className="chev" />
            <span className="side-icon">
              <Layers size={15} />
            </span>
            <span className="side-label">Review</span>
            {due > 0 && <span className="side-count">{due}</span>}
          </div>
        )}
        {counts.locked > 0 && <Item kind="locked" icon={<Lock size={15} />} label="Locked" count={counts.locked} />}
        <div className="side-heading">Tags</div>
        {tree.length === 0 && <div className="side-hint">Type #tag in a note</div>}
        {tree.map((n) => (
          <TagRow key={n.path} node={n} depth={0} />
        ))}
      </div>
      <div className="side-bottom">
        <Item kind="archive" icon={<Archive size={15} />} label="Archive" count={counts.archive} />
        <Item kind="trash" icon={<Trash2 size={15} />} label="Trash" count={counts.trash} />
        <div className="side-item" onClick={() => useApp.getState().set({ modal: { type: "settings" } })}>
          <span className="chev" />
          <span className="side-icon">
            <Settings size={15} />
          </span>
          <span className="side-label">Settings</span>
        </div>
      </div>
    </aside>
  );
}
