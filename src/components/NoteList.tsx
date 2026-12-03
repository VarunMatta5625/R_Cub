import { Lock, Pin, Plus, Search, X } from "lucide-react";
import { Fragment, memo, useEffect, useRef } from "react";
import { relTime } from "../lib/format";
import { useRelated } from "../lib/meaning";
import { confirmEmptyTrash } from "../lib/trash";
import { noteMenu } from "../lib/noteActions";
import type { Summary } from "../lib/api";
import { useApp } from "../store";
import { showMenuAt } from "./ContextMenu";

// The backend wraps search hits in \x01 ... \x02.
function Snippet({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\x01[^\x02]*\x02)/).map((part, i) =>
        part.startsWith("\x01") ? <mark key={i}>{part.slice(1, -1)}</mark> : <Fragment key={i}>{part}</Fragment>,
      )}
    </>
  );
}

const VIEW_TITLES: Record<string, string> = {
  notes: "Notes",
  todo: "Todo",
  untagged: "Untagged",
  archive: "Archive",
  trash: "Trash",
  locked: "Locked",
  all: "All Notes",
};

const Row = memo(function Row({ n, selected, inPane }: { n: Summary; selected: boolean; inPane: boolean }) {
  const openNote = useApp((s) => s.openNote);
  return (
    <div
      className={"note-row" + (selected ? " selected" : "") + (inPane && !selected ? " in-pane" : "")}
      onClick={(e) => openNote(n.id, { split: e.metaKey })}
      onContextMenu={(e) => showMenuAt(e, noteMenu(n))}
    >
      <div className="note-top">
        <span className="note-title">{n.title}</span>
        {n.pinned && <Pin size={11} className="note-flag" />}
        {n.locked && <Lock size={11} className="note-flag" />}
        <span className="note-date">{relTime(n.updatedAt)}</span>
      </div>
      <div className="note-snippet">{n.locked ? "Locked" : <Snippet text={n.snippet} />}</div>
      {n.tags.length > 0 && (
        <div className="note-tags">
          {n.tags.slice(0, 4).map((t) => (
            <span key={t}>#{t}</span>
          ))}
        </div>
      )}
    </div>
  );
});

export function NoteList() {
  const notes = useApp((s) => s.notes);
  const listLimit = useApp((s) => s.listLimit);
  const view = useApp((s) => s.view);
  const tag = useApp((s) => s.tag);
  const query = useApp((s) => s.query);
  const setQuery = useApp((s) => s.setQuery);
  const panes = useApp((s) => s.panes);
  const activePane = useApp((s) => s.activePane);
  const newNote = useApp((s) => s.newNote);
  const trashCount = useApp((s) => s.counts.trash);
  const active = panes.find((p) => p.id === activePane)?.noteId;
  const open = new Set(panes.map((p) => p.noteId));
  const input = useRef<HTMLInputElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const hasMore = notes.length >= listLimit;
  const related = useRelated();

  // Rows are fetched and rendered a page at a time: the next page loads when the end of the list nears the viewport.
  useEffect(() => {
    const el = more.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && useApp.getState().loadMore(), { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, listLimit]);
  const title = view === "tag" ? "#" + tag : VIEW_TITLES[view];
  return (
    <section className="list">
      <div className="list-head" data-tauri-drag-region>
        <div className="list-title" data-tauri-drag-region>
          {title}
        </div>
        <button className="icon-btn" title="New note (⌘N)" onClick={() => void newNote()}>
          <Plus size={17} />
        </button>
      </div>
      <div className="search">
        <Search size={13} />
        <input
          id="search"
          ref={input}
          value={query}
          placeholder="Search   #tag  @todo  @title  -exclude"
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Results open without taking the keyboard, so Enter is how to move into the one shown.
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              const s = useApp.getState();
              // With no word match, the best related note is the one meant.
              const id = (notes.length === 0 && related[0]?.id) || s.panes.find((p) => p.id === s.activePane)?.noteId;
              if (!id) return;
              s.openNote(id);
              document.querySelector<HTMLElement>('.pane.active .cm-content, .pane.active .lockscreen input[type="password"]')?.focus();
              return;
            }
            if (e.key === "Escape") {
              setQuery("");
              input.current?.blur();
            }
          }}
        />
        {query && (
          <button className="icon-btn tiny" onClick={() => setQuery("")}>
            <X size={12} />
          </button>
        )}
      </div>
      {view === "trash" && trashCount > 0 && (
        <button className="trash-empty" onClick={() => void confirmEmptyTrash()}>
          Empty Trash
        </button>
      )}
      <div className="list-scroll">
        {notes.map((n) => (
          <Row key={n.id} n={n} selected={n.id === active} inPane={open.has(n.id)} />
        ))}
        {hasMore && <div ref={more} className="list-more" />}
        {notes.length === 0 && <div className="list-empty">{query ? "No matching notes" : "No notes"}</div>}
        {related.length > 0 && !hasMore && (
          <>
            <div className="list-related">Related by meaning</div>
            {related.map((n) => (
              <Row key={n.id} n={n} selected={n.id === active} inPane={open.has(n.id)} />
            ))}
          </>
        )}
      </div>
    </section>
  );
}
