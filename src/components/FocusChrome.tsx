import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { editorText, publishLive, useLiveText } from "../editor/registry";
import { countWords } from "../lib/parse";
import { useSettings, type FocusScope } from "../lib/settings";
import { useApp } from "../store";

const SCOPES: [FocusScope, string][] = [
  ["sentence", "Sentence"],
  ["paragraph", "Paragraph"],
  ["off", "Off"],
];

/** Auto-hiding controls + word count shown over focus mode. Moves with the mouse, fades after 2.5s. */
export function FocusChrome() {
  const s = useSettings();
  const noteId = useApp((st) => st.panes.find((p) => p.id === st.activePane)?.noteId);
  const text = useLiveText((st) => (noteId ? st.text[noteId] : "")) ?? "";
  const [awake, setAwake] = useState(true);
  const [startWords] = useState(() => countWords((noteId && editorText(noteId)) || ""));

  useEffect(() => {
    if (noteId) publishLive(noteId);
  }, [noteId]);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const wake = () => {
      setAwake(true);
      clearTimeout(t);
      t = setTimeout(() => setAwake(false), 2500);
    };
    wake();
    window.addEventListener("mousemove", wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener("mousemove", wake);
    };
  }, []);

  const words = countWords(text);
  const delta = words - startWords;
  return (
    <>
      <div className={"focus-bar" + (awake ? " awake" : "")}>
        <div className="seg">
          {SCOPES.map(([id, label]) => (
            <button key={id} className={s.focusScope === id ? "on" : ""} onClick={() => s.set({ focusScope: id })}>
              {label}
            </button>
          ))}
        </div>
        <button className={"chip" + (s.typewriter ? " on" : "")} onClick={() => s.set({ typewriter: !s.typewriter })}>
          {s.typewriter && <Check size={12} />} Typewriter
        </button>
        <button className={"chip" + (s.syntaxHighlight ? " on" : "")} onClick={() => s.set({ syntaxHighlight: !s.syntaxHighlight })}>
          {s.syntaxHighlight && <Check size={12} />} Syntax
        </button>
        <button className="icon-btn" title="Exit focus (Esc)" onClick={() => useApp.getState().setFocus(false)}>
          <X size={16} />
        </button>
      </div>
      <div className={"focus-stats" + (awake ? " awake" : "")}>
        {words} words · {Math.max(1, Math.round(words / 220))} min{delta !== 0 ? ` · ${delta > 0 ? "+" : ""}${delta} this session` : ""}
      </div>
    </>
  );
}
