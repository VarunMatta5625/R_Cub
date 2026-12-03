import { closeSearchPanel, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import { typingElsewhere } from "../lib/focus";
import { api } from "../lib/api";
import { linkTargets, resolveLink } from "../lib/embeds";
import { analyze, isBlank } from "../lib/parse";
import { useSettings } from "../lib/settings";
import { useApp } from "../store";
import { dropImage, overImage } from "./imageActions";
import { pdfMarkdown } from "../lib/pdfAttach";
import { savePdf } from "../lib/api";
import { blockAtCursor, exitEmptyQuote, formatCommands, formattingKeymap, insertTemplateBlock } from "./commands";
import { completions } from "./complete";
import { embedWidgets } from "./embedWidgets";
import { focusDim, typewriter } from "./focus";
import { folding, restoreFolds } from "./folding";
import { latexWidgets } from "./latexWidgets";
import { noteIdOf } from "./noteId";
import { hideSyntax, interactions, livePreview } from "./livePreview";
import { plotWidgets } from "./plotWidgets";
import { posHighlight } from "./pos";
import { tableWidgets } from "./tableWidget";
import { registerEditor, useLiveText } from "./registry";
import { LockScreen } from "../components/LockScreen";

type Load =
  | { status: "loading" }
  | { status: "error"; msg: string }
  | { status: "locked"; title: string }
  | { status: "ready"; body: string; locked: boolean };

const SAVE_DELAY = 250;

const hideC = new Compartment();
const spellC = new Compartment();
const focusC = new Compartment();
const typeC = new Compartment();
const posC = new Compartment();

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

const isPdfFile = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const attachable = (list: FileList | undefined) => [...(list ?? [])].filter((f) => f.type.startsWith("image/") || isPdfFile(f));

async function insertFiles(view: EditorView, files: File[], pos: number) {
  const noteId = view.state.facet(noteIdOf);
  const parts: string[] = [];
  try {
    for (const f of files) {
      if (isPdfFile(f)) parts.push(pdfMarkdown(f.name, await savePdf(new Uint8Array(await f.arrayBuffer()), noteId)));
      else {
        const ext = f.type.split("/")[1]?.replace("svg+xml", "svg") ?? "png";
        parts.push(`![](att:${await api.saveAttachment(await fileToBase64(f), ext, noteId)})`);
      }
    }
  } catch (e) {
    useApp.getState().notify("Could not attach the file: " + e);
  }
  if (!parts.length) return;
  const insert = parts.join("\n") + "\n";
  view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, userEvent: "input.paste" });
}

function insertParagraph(view: EditorView, markdown: string) {
  const { doc } = view.state;
  const line = doc.lineAt(view.state.selection.main.head);
  const empty = !line.text.trim();
  const above = !empty || (line.number > 1 && doc.line(line.number - 1).text.trim()) ? "\n" : "";
  const insert = (empty ? above : "\n" + above) + markdown + "\n";
  const from = empty ? line.from : line.to;
  view.dispatch({ changes: { from, to: line.to, insert }, selection: { anchor: from + insert.length }, userEvent: "input", scrollIntoView: true });
}

const spellAttrs = (on: boolean) =>
  EditorView.contentAttributes.of({ spellcheck: String(on), autocorrect: on ? "on" : "off", autocapitalize: on ? "sentences" : "off" });

export function Editor({ noteId, active, quiet }: { noteId: string; active: boolean; quiet?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const settings = useSettings();
  const focus = useApp((s) => s.focus);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const n = await api.get(noteId);
        if (cancelled) return;
        if (!n.locked) return setLoad({ status: "ready", body: n.body, locked: false });
        const pw = useApp.getState().passwords[noteId];
        if (pw) {
          try {
            const body = await api.unlock(noteId, pw);
            if (!cancelled) setLoad({ status: "ready", body, locked: true });
            return;
          } catch {
            useApp.getState().setPassword(noteId, null);
          }
        }
        if (!cancelled) setLoad({ status: "locked", title: n.title });
      } catch (e) {
        if (!cancelled) setLoad({ status: "error", msg: String(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  const ready = load.status === "ready";
  const initial = load.status === "ready" ? load : null;

  // Create the editor once the note is loaded.
  useEffect(() => {
    if (!initial || !host.current) return;
    const locked = initial.locked;
    const app = useApp.getState;
    const s = useSettings.getState();
    let dirty = false;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let liveTimer: ReturnType<typeof setTimeout> | undefined;
    let chain: Promise<void> = Promise.resolve();

    // Live text feeds the inspector and focus bar only; skip the copy while neither is showing.
    const liveWanted = () => app().inspectorOpen || app().focus;

    const save = (): Promise<void> => {
      clearTimeout(saveTimer);
      if (!dirty) return chain;
      dirty = false;
      const text = view.state.doc.toString();
      const meta = analyze(text);
      const pw = locked ? app().passwords[noteId] : undefined;
      chain = chain
        .then(() => (locked && !pw ? Promise.reject("note is locked") : api.save(noteId, text, meta, pw)))
        .then(() => app().refreshSoon())
        .catch((e) => app().notify(`Save failed: ${e}`));
      return chain;
    };

    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial.body,
        extensions: [
          noteIdOf.of(noteId),
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          livePreview,
          latexWidgets,
          tableWidgets,
          embedWidgets,
          plotWidgets,
          folding(noteId),
          hideC.of(hideSyntax.of(s.hideSyntax)),
          spellC.of(spellAttrs(s.spellcheck)),
          focusC.of([]),
          typeC.of([]),
          posC.of([]),
          search({ top: true }),
          completions(() => [...new Set(app().tagPairs.map((p) => p.tag))].sort()),
          interactions({
            openLink: async (value, split) => {
              const found = await resolveLink(value, api.findByTitle);
              if (found) return app().openNote(found.id, { split });
              // `Note#Heading` with no such note makes "Note".
              const wanted = linkTargets(value);
              await app().newNote({ split, body: `${wanted[wanted.length - 1].title}\n\n` });
            },
            openTag: (tag) => app().setView("tag", tag),
            noteId,
          }),
          Prec.highest(keymap.of([{ key: "Enter", run: exitEmptyQuote }])),
          keymap.of([
            ...formattingKeymap,
            { key: "Mod-Alt-f", run: openSearchPanel },
            { key: "Escape", run: closeSearchPanel },
            ...searchKeymap.filter((k) => k.key !== "Mod-f" && k.key !== "Escape"),
            indentWithTab,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.domEventHandlers({
            blur: () => void save(),
            paste(e, v) {
              const files = attachable(e.clipboardData?.files);
              if (!files.length) return false;
              e.preventDefault();
              void insertFiles(v, files, v.state.selection.main.head);
              return true;
            },
            drop(e, v) {
              const files = attachable(e.dataTransfer?.files);
              if (!files.length) return false;
              e.preventDefault();
              void insertFiles(v, files, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head);
              return true;
            },
          }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            dirty = true;
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => void save(), SAVE_DELAY);
            if (liveWanted()) {
              clearTimeout(liveTimer);
              liveTimer = setTimeout(() => useLiveText.getState().set(noteId, u.state.doc.toString()), 250);
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    restoreFolds(view, noteId);
    // Dragged images are handled before the editor sees the event: CodeMirror ignores events that start inside a widget,
    // which is exactly where a drop onto another picture lands.
    view.dom.addEventListener("dragover", (e) => overImage(e) && e.stopPropagation(), true);
    view.dom.addEventListener("drop", (e) => dropImage(e, view) && e.stopPropagation(), true);
    if (liveWanted()) useLiveText.getState().set(noteId, initial.body);

    const unregister = registerEditor(noteId, {
      getText: () => view.state.doc.toString(),
      flush: save,
      exec: (id) => {
        view.focus();
        return formatCommands[id](view);
      },
      insertBlock: (info, body) => {
        view.focus();
        return insertTemplateBlock(view, info, body);
      },
      blockAtCursor: () => blockAtCursor(view),
      insert: (markdown) => insertParagraph(view, markdown),
      jump: (line) => {
        const l = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
        view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: "start", yMargin: 60 }) });
        view.focus();
      },
    });

    return () => {
      unregister();
      clearTimeout(liveTimer);
      useLiveText.getState().drop(noteId);
      const finalText = view.state.doc.toString();
      void save();
      view.destroy();
      viewRef.current = null;
      // Leaving a note: drop its session password; discard it if it was never written to.
      void chain.then(() => {
        const st = app();
        // A PDF viewer opened from the note still needs it unlocked.
        if (st.panes.some((p) => p.noteId === noteId || p.pdf?.noteId === noteId)) return;
        if (locked) st.setPassword(noteId, null);
        else if (isBlank(finalText)) api.remove(noteId).then(() => st.refreshSoon());
      });
    };
  }, [initial, noteId]);

  // Live settings -> editor.
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch({ effects: [hideC.reconfigure(hideSyntax.of(settings.hideSyntax)), spellC.reconfigure(spellAttrs(settings.spellcheck))] });
  }, [ready, settings.hideSyntax, settings.spellcheck, settings.calcDigits, settings.calcScientific]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch({
      effects: [
        focusC.reconfigure(focus && settings.focusScope !== "off" ? focusDim(settings.focusScope) : []),
        typeC.reconfigure(focus && settings.typewriter ? typewriter : []),
      ],
    });
  }, [ready, focus, settings.focusScope, settings.typewriter]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    if (!settings.syntaxHighlight) return void v.dispatch({ effects: posC.reconfigure([]) });
    let stale = false;
    void import("compromise").then(({ default: nlp }) => {
      if (!stale && viewRef.current === v) v.dispatch({ effects: posC.reconfigure(posHighlight(nlp as never)) });
    });
    return () => {
      stale = true;
    };
  }, [ready, settings.syntaxHighlight]);

  useEffect(() => {
    // A search result that opens by itself must not catch the rest of what is being typed.
    if (ready && active && !(quiet && typingElsewhere())) viewRef.current?.focus();
  }, [ready, active, focus, quiet]);

  if (load.status === "locked") {
    return (
      <LockScreen
        noteId={noteId}
        title={load.title}
        quiet={quiet}
        onUnlock={async (pw) => {
          const body = await api.unlock(noteId, pw);
          useApp.getState().setPassword(noteId, pw);
          setLoad({ status: "ready", body, locked: true });
        }}
      />
    );
  }
  if (load.status === "error") return <div className="pane-empty">{load.msg}</div>;
  return <div className="editor-host" ref={host} />;
}
