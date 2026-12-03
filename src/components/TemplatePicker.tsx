import { useEffect, useMemo, useRef, useState } from "react";
import { insertBlock } from "../editor/registry";
import { renderBlock, type Shown } from "../latex/render";
import { allTemplates, filterTemplates, removeUserTemplate, type Template } from "../latex/templates";
import { useApp } from "../store";
import { Overlay } from "./Overlay";

const previews = new Map<string, Shown>();

/** Pick a ready-made LaTeX block (equation, plot, diagram, circuit, molecule) to drop into the note. */
export function TemplatePicker({ noteId }: { noteId: string }) {
  const [all, setAll] = useState<Template[]>([]);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = () => useApp.getState().set({ modal: null });
  const items = useMemo(() => filterTemplates(all, q), [all, q]);
  const current = items[Math.min(sel, items.length - 1)];

  useEffect(() => {
    void allTemplates().then(setAll);
  }, []);

  useEffect(() => {
    list.current?.querySelector(".quick-item.selected")?.scrollIntoView({ block: "nearest" });
  }, [sel, items]);

  // Preview of the highlighted template; waits briefly so moving through the list does not queue TeX runs.
  useEffect(() => {
    if (!current) return setShown(null);
    const key = current.info + "\0" + current.body;
    const hit = previews.get(key);
    if (hit) return setShown(hit);
    setShown(null);
    const ctl = new AbortController();
    const t = setTimeout(() => {
      void renderBlock(current.body, current.info, { signal: ctl.signal }).then((s) => {
        if (ctl.signal.aborted) return;
        previews.set(key, s);
        setShown(s);
      });
    }, 180);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [current?.id]);

  const insert = (t: Template | undefined) => {
    if (!t) return;
    close();
    if (!insertBlock(noteId, t.info, t.body)) useApp.getState().notify("Open an editable note first");
  };
  const remove = async (t: Template | undefined) => {
    if (!t || !t.id.startsWith("user:")) return;
    await removeUserTemplate(t.id);
    setAll((a) => a.filter((x) => x.id !== t.id));
    useApp.getState().notify("Template deleted");
  };

  return (
    <Overlay onClose={close}>
      <div className="dialog quick templates" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          placeholder="Search templates: plot, circuit, flowchart, matrix…"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
            else if (e.key === "Enter") (e.preventDefault(), insert(current)); // else the Enter lands in the editor that just got focus
            else if (e.key === "Escape") close();
            else if (e.key === "Backspace" && e.metaKey) (e.preventDefault(), void remove(current));
          }}
        />
        <div className="tpl-body">
          <div className="quick-list tpl-list" ref={list}>
            {items.map((t, i) => (
              <div key={t.id}>
                {(i === 0 || items[i - 1].group !== t.group) && <div className="tpl-group">{t.group}</div>}
                <div className={"quick-item" + (i === sel ? " selected" : "")} onMouseMove={() => setSel(i)} onClick={() => insert(t)}>
                  <span className="quick-title">{t.name}</span>
                </div>
              </div>
            ))}
            {items.length === 0 && <div className="list-empty">{all.length ? "No matches" : "Loading…"}</div>}
          </div>
          <div className="tpl-preview">
            {!current ? null : !shown ? (
              <div className="muted">Rendering…</div>
            ) : shown.ok ? (
              <div className="tpl-figure" dangerouslySetInnerHTML={{ __html: shown.html }} />
            ) : (
              <div className="latex-err">
                <div className="latex-err-title">LaTeX error: {shown.message}</div>
                {shown.context && <pre className="latex-err-ctx">{shown.context}</pre>}
              </div>
            )}
          </div>
        </div>
        <div className="quick-hint">↵ insert · ↑↓ choose{current?.id.startsWith("user:") ? " · ⌘⌫ delete" : ""} · esc close · save your own from the Format menu</div>
      </div>
    </Overlay>
  );
}
