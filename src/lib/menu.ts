import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { formatCommands, type FormatId } from "../editor/commands";
import { blockAtCursor, editorText, execFormat, flushAll } from "../editor/registry";
import { addUserTemplate } from "../latex/templates";
import { useApp } from "../store";
import { api } from "./api";
import { typingElsewhere } from "./focus";
import { exportHtml, exportMarkdown, printNote } from "./exportNote";
import { openDailyNote } from "./dailyNote";
import { importMarkdown } from "./importNotes";
import { attachPdf } from "./pdfAttach";
import { saveAsTemplate } from "./noteActions";

const activeNoteId = () => {
  const s = useApp.getState();
  return s.panes.find((p) => p.id === s.activePane)?.noteId ?? null;
};

/** Saves everything pending, then really quits (the Rust side waits for this, with a timeout). */
export async function quitApp() {
  try {
    await flushAll();
  } finally {
    await invoke("quit_app");
  }
}

async function withActiveNote(fn: (id: string) => Promise<unknown> | unknown) {
  const id = activeNoteId();
  if (!id) return useApp.getState().notify("No note open");
  await fn(id);
}

async function exportActive(kind: "md" | "html" | "pdf") {
  await withActiveNote(async (id) => {
    const n = await api.summary(id);
    const body = editorText(id) ?? (n.locked ? null : (await api.get(id)).body);
    if (body === null) return useApp.getState().notify("Unlock the note first");
    if (kind === "md") await exportMarkdown(n.title, body);
    else if (kind === "html") await exportHtml(n.title, body, id);
    else await printNote(body, id);
  });
}

/** Asks for a name and stores the LaTeX block under the cursor as a template of the user's own. */
export function saveBlockAsTemplate(noteId: string) {
  const s = useApp.getState();
  const block = blockAtCursor(noteId);
  if (!block) return s.notify("Click inside a ||| block first, then save it as a template");
  s.set({
    modal: {
      type: "prompt",
      title: "Save as template",
      label: "Template name",
      initial: "",
      confirm: "Save",
      onSubmit: (name) => void addUserTemplate(name, block.info, block.body).then(() => useApp.getState().notify("Template saved")).catch((e) => useApp.getState().notify("Could not save: " + e)),
    },
  });
}

async function flag(name: "pinned" | "archived" | "trashed") {
  await withActiveNote(async (id) => {
    const n = await api.summary(id);
    await useApp.getState().setFlag(id, name, !n[name]);
  });
}

function run(id: string) {
  const s = useApp.getState();
  if (id.startsWith("fmt:")) {
    const fid = id.slice(4) as FormatId;
    if (!(fid in formatCommands)) return;
    // Formatting acts at the note's cursor, which is out of sight behind a dialog or while another control has the keyboard.
    if (s.modal || typingElsewhere()) return;
    return withActiveNote((n) => {
      if (!execFormat(n, fid)) s.notify("Open an editable note first");
    });
  }
  switch (id) {
    case "settings":
    case "shortcuts":
      return s.set({ modal: { type: "settings" } });
    case "new":
      return s.newNote();
    case "new_split":
      return s.newNote({ split: true });
    case "daily":
      return openDailyNote();
    case "new_template":
      return s.set({ modal: { type: "noteTemplates" } });
    case "save_template":
      return withActiveNote(async (n) => saveAsTemplate(await api.summary(n)));
    case "quick_open":
      return s.set({ modal: { type: "quickopen", split: false } });
    case "import":
      return importMarkdown();
    case "attach_pdf":
      return withActiveNote((n) => attachPdf(n));
    case "export_md":
      return exportActive("md");
    case "export_html":
      return exportActive("html");
    case "print":
      return exportActive("pdf");
    case "close":
      if (s.modal) return s.set({ modal: null });
      // Several panes: close the focused one. Otherwise hide the window (the app keeps running, like any Mac app).
      return s.panes.length > 1 ? s.closePane() : getCurrentWindow().hide();
    case "find":
      return (document.getElementById("search") as HTMLInputElement | null)?.focus();
    case "sidebar":
      return s.set({ sidebarOpen: !s.sidebarOpen });
    case "list":
      return s.set({ listOpen: !s.listOpen });
    case "inspector":
      return s.set({ inspectorOpen: !s.inspectorOpen });
    case "focus":
      return s.setFocus(!s.focus);
    case "review":
      return s.set({ modal: { type: "review" } });
    case "split":
      return s.splitPane();
    case "split_dir":
      return s.toggleSplitDir();
    case "pane_prev":
      return s.cyclePane(-1);
    case "pane_next":
      return s.cyclePane(1);
    case "note_pin":
      return flag("pinned");
    case "note_archive":
      return flag("archived");
    case "note_trash":
      return flag("trashed");
    case "tpl_insert":
      return withActiveNote((n) => s.set({ modal: { type: "templates", noteId: n } }));
    case "tpl_save":
      return withActiveNote((n) => saveBlockAsTemplate(n));
    case "note_lock":
      return withActiveNote((n) => s.set({ modal: { type: "setLock", noteId: n } }));
    case "note_duplicate":
      return withActiveNote(async (n) => {
        const locked = (await api.summary(n)).locked;
        let body = editorText(n) ?? (locked ? null : (await api.get(n)).body);
        if (body === null) return s.notify("Unlock the note first");
        if (locked) body = await api.revealAttachments(n, body);
        await s.newNote({ body });
      });
  }
}

/** Wires native menu clicks and the quit handshake. Returns an unsubscribe function. */
export async function initNativeMenu(): Promise<() => void> {
  const offs = await Promise.all([
    listen<string>("menu", (e) => {
      void Promise.resolve(run(e.payload)).catch((err) => useApp.getState().notify(String(err)));
    }),
    listen("flush-quit", () => void quitApp()),
  ]);
  return () => offs.forEach((f) => f());
}
