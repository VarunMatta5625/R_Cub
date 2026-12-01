import { ask } from "@tauri-apps/plugin-dialog";
import { editorText, flushNote } from "../editor/registry";
import type { MenuItem } from "../components/ContextMenu";
import { api, type Summary } from "./api";
import { exportHtml, exportMarkdown, printNote } from "./exportNote";
import { analyze } from "./parse";
import { useApp } from "../store";

async function bodyOf(n: Summary): Promise<string | null> {
  const live = editorText(n.id);
  if (live !== undefined) return live;
  if (n.locked) {
    useApp.getState().notify("Unlock the note first");
    return null;
  }
  return (await api.get(n.id)).body;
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
    { label: "Info, Outline and History", onClick: () => app.set({ inspectorOpen: true }) },
    { label: n.archived ? "Unarchive" : "Archive", onClick: guard(() => app.setFlag(n.id, "archived", !n.archived)) },
    n.locked
      ? { label: "Remove Lock", onClick: guard(() => removeLock(n)) }
      : { label: "Lock with Password…", onClick: () => app.set({ modal: { type: "setLock", noteId: n.id } }) },
    {
      label: "Duplicate",
      onClick: guard(async () => {
        const body = await bodyOf(n);
        if (body !== null) await app.newNote({ body, split: false });
      }),
    },
    { sep: true },
    { label: "Export as Markdown…", onClick: exp(exportMarkdown) },
    { label: "Export as HTML…", onClick: exp(exportHtml) },
    { label: "Print / Save as PDF…", onClick: exp((_t, body) => printNote(body)) },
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
