import { useEffect, useRef, useState } from "react";
import { createFromTemplate } from "../lib/noteActions";
import { BUILTIN_NOTE_TEMPLATES, removeNoteTemplate, userNoteTemplates, type NoteTemplate } from "../lib/noteTemplates";
import { useApp } from "../store";
import { Overlay } from "./Overlay";

/** Pick a whole-note template to start a new note from. */
export function NoteTemplatePicker() {
  const [mine, setMine] = useState<NoteTemplate[]>([]);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const close = () => useApp.getState().set({ modal: null });
  const items = [...mine, ...BUILTIN_NOTE_TEMPLATES].filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()));
  const at = Math.min(sel, items.length - 1);
  const current = items[at];

  useEffect(() => {
    void userNoteTemplates().then(setMine).catch((e) => useApp.getState().notify("Could not read templates: " + e));
  }, []);
  useEffect(() => {
    list.current?.querySelector(".quick-item.selected")?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const use = (t: NoteTemplate | undefined) => {
    if (!t) return;
    close();
    createFromTemplate(t);
  };
  const remove = async (t: NoteTemplate | undefined) => {
    if (!t || t.id.startsWith("builtin:")) return;
    await removeNoteTemplate(t.id);
    setMine((a) => a.filter((x) => x.id !== t.id));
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
          placeholder="New note from template…"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setSel(Math.min(items.length - 1, at + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setSel(Math.max(0, at - 1)));
            else if (e.key === "Enter") (e.preventDefault(), use(current));
            else if (e.key === "Escape") close();
            else if (e.key === "Backspace" && e.metaKey) (e.preventDefault(), void remove(current));
          }}
        />
        <div className="tpl-body">
          <div className="quick-list tpl-list" ref={list}>
            {items.map((t, i) => (
              <div key={t.id} className={"quick-item" + (i === at ? " selected" : "")} onMouseMove={() => setSel(i)} onClick={() => use(t)}>
                <span className="quick-title">{t.name}</span>
                {!t.id.startsWith("builtin:") && <span className="muted"> mine</span>}
              </div>
            ))}
            {items.length === 0 && <div className="list-empty">No matches</div>}
          </div>
          <pre className="tpl-preview tpl-text">{current?.body}</pre>
        </div>
        <div className="quick-hint">↵ new note · ↑↓ choose{current && !current.id.startsWith("builtin:") ? " · ⌘⌫ delete" : ""} · esc close · save your own from the File menu</div>
      </div>
    </Overlay>
  );
}
