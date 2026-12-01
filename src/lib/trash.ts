import { ask } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { useApp } from "../store";

export async function confirmEmptyTrash() {
  if (!(await ask("Permanently delete everything in the Trash?", { kind: "warning", title: "Empty Trash" }))) return;
  await api.emptyTrash();
  const s = useApp.getState();
  // The list is paged, so ask the backend which open notes are gone instead of scanning the visible rows.
  const panes = await Promise.all(
    s.panes.map(async (p) => (p.noteId && !(await api.summary(p.noteId).then(() => true, () => false)) ? { ...p, noteId: null } : p)),
  );
  s.set({ panes });
  await s.refresh();
}
