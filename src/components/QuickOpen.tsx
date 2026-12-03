import { useEffect, useRef, useState } from "react";
import { api, type Summary } from "../lib/api";
import { relTime } from "../lib/format";
import { useApp } from "../store";
import { Overlay } from "./Overlay";

export function QuickOpen({ split }: { split: boolean }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Summary[]>([]);
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const close = () => useApp.getState().set({ modal: null });

  useEffect(() => {
    let stale = false;
    const t = setTimeout(() => {
      api.list({ view: "all", query: q }).then((r) => {
        if (!stale) {
          setItems(r.slice(0, 50));
          setSel(0);
        }
      });
    }, 60);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q]);

  useEffect(() => {
    list.current?.children[sel]?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const open = (n: Summary | undefined, inSplit: boolean) => {
    if (!n) return;
    close();
    useApp.getState().openNote(n.id, { split: inSplit });
  };

  return (
    <Overlay onClose={close}>
      <div className="dialog quick" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          placeholder={split ? "Open note in a new split…" : "Jump to note…"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
            else if (e.key === "Enter") (e.preventDefault(), open(items[sel], split || e.metaKey)); // else the Enter lands in the editor that gets focus
            else if (e.key === "Escape") close();
          }}
        />
        <div className="quick-list" ref={list}>
          {items.map((n, i) => (
            <div key={n.id} className={"quick-item" + (i === sel ? " selected" : "")} onMouseMove={() => setSel(i)} onClick={(e) => open(n, split || e.metaKey)}>
              <span className="quick-title">{n.title}</span>
              <span className="muted">{relTime(n.updatedAt)}</span>
            </div>
          ))}
          {items.length === 0 && <div className="list-empty">No matches</div>}
        </div>
        <div className="quick-hint">↵ open · ⌘↵ open in split · esc close</div>
      </div>
    </Overlay>
  );
}
