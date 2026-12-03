import { ask } from "@tauri-apps/plugin-dialog";
import { editorText, flushNote } from "../editor/registry";
import type { MenuItem } from "../components/ContextMenu";
import { api, type Summary } from "./api";
import { exportHtml, exportMarkdown, printNote } from "./exportNote";
import { analyze } from "./parse";
import { useApp } from "../store";
import { attachPdf } from "./pdfAttach";
import { fillTemplate, needsTitle, saveNoteTemplate, type NoteTemplate } from "./noteTemplates";

async function bodyOf(n: Summary): Promise<string | null> {
  const live = editorText(n.id);
  if (live !== undefined) return live;
  if (n.locked) {
    useApp.getState().notify("Unlock the note first");
    return null;
  }
  return (await api.get(n.id)).body;
}

/** Starts a new note from a template, asking for the title if the template uses one. */
export function createFromTemplate(t: NoteTemplate) {
  const app = useApp.getState();
  const make = (title: string) => {
    const { view, tag } = useApp.getState();
    const body = fillTemplate(t.body, title.trim());
    // Made inside a tag's list, the note takes that tag so that it shows up there.
    void useApp
      .getState()
      .newNote({ body: view === "tag" && tag ? `${body.trimEnd()}\n\n#${tag.includes(" ") ? tag + "#" : tag}\n` : body })
      .catch((e) => useApp.getState().notify(String(e)));
  };
  if (!needsTitle(t.body)) return make("");
  app.set({ modal: { type: "prompt", title: t.name, label: "Title", initial: "", confirm: "Create", onSubmit: make } });
}

/** Asks for a name and keeps the note's text as a template of the user's own. */
export async function saveAsTemplate(n: Summary) {
  const app = useApp.getState();
  // A template is stored readable and synced, so a locked note never becomes one.
  if (n.locked) return app.notify("A locked note cannot be saved as a template");
  const body = await bodyOf(n);
  if (body === null) return;
  app.set({
    modal: {
      type: "prompt",
      title: "Save as note template",
      label: "Template name (pictures and PDFs are left out)",
      initial: n.title,
      confirm: "Save",
      onSubmit: (name) => void saveNoteTemplate(name, body).then(() => useApp.getState().notify("Template saved")).catch((e) => useApp.getState().notify("Could not save: " + e)),
    },
  });
}

async function removeLock(n: Summary) {
  const app = useApp.getState();
  const pw = app.passwords[n.id];
  if (!pw) return app.notify("Open and unlock the note first");
  await flushNote(n.id);
  const meta = analyze(await api.unlock(n.id, pw));
  await api.removeLock(n.id, pw, meta);
  app.setPassword(n.id, null);
  app.bumpReload(n.id);
  await app.refresh();
}

export function noteMenu(n: Summary): MenuItem[] {
  const app = useApp.getState();
  const guard = (fn: () => Promise<unknown> | unknown) => () => void Promise.resolve(fn()).catch((e) => app.notify(String(e)));
  if (n.trashed) {
    return [
      { label: "Restore", onClick: guard(() => app.setFlag(n.id, "trashed", false)) },
      {
        label: "Delete Forever…",
        danger: true,
        onClick: guard(async () => {
          if (await ask(`Permanently delete “${n.title}”?`, { kind: "warning", title: "Delete note" })) await app.deleteForever(n.id);
        }),
      },
    ];
  }
  const exp = (fn: (title: string, body: string) => Promise<unknown>) =>
    guard(async () => {
      const body = await bodyOf(n);
      if (body !== null) await fn(n.title, body);
    });
  return [
    { label: n.pinned ? "Unpin" : "Pin to Top", onClick: guard(() => app.setFlag(n.id, "pinned", !n.pinned)) },
    { label: "Open in Split", onClick: () => app.openNote(n.id, { split: true }) },
    {
      label: "Focus Mode",
      onClick: () => {
        app.openNote(n.id);
        app.setFocus(true);
      },
    },
    {
      label: "Attach PDF…",
      onClick: guard(async () => {
        app.openNote(n.id);
        await attachPdf(n.id);
      }),
    },
    { label: "Info, Outline and History", onClick: () => app.set({ inspectorOpen: true }) },
    { label: n.archived ? "Unarchive" : "Archive", onClick: guard(() => app.setFlag(n.id, "archived", !n.archived)) },
    n.locked
      ? { label: "Remove Lock", onClick: guard(() => removeLock(n)) }
      : { label: "Lock with Password…", onClick: () => app.set({ modal: { type: "setLock", noteId: n.id } }) },
    {
      label: "Duplicate",
      onClick: guard(async () => {
        let body = await bodyOf(n);
        if (body === null) return;
        // The copy is an ordinary note, so it needs readable copies of encrypted attachments.
        if (n.locked) body = await api.revealAttachments(n.id, body);
        await app.newNote({ body, split: false });
      }),
    },
    ...(n.locked ? [] : [{ label: "Save as Note Template…", onClick: guard(() => saveAsTemplate(n)) }]),
    { sep: true },
    { label: "Export as Markdown…", onClick: exp(exportMarkdown) },
    { label: "Export as HTML…", onClick: exp((title, body) => exportHtml(title, body, n.id)) },
    { label: "Print / Save as PDF…", onClick: exp((_t, body) => printNote(body, n.id)) },
    {
      label: "Copy Markdown",
      onClick: guard(async () => {
        const body = await bodyOf(n);
        if (body !== null) {
          await navigator.clipboard.writeText(body);
          app.notify("Copied");
        }
      }),
    },
    { sep: true },
    { label: "Move to Trash", danger: true, onClick: guard(() => app.setFlag(n.id, "trashed", true)) },
  ];
}
