import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { flushAll } from "../editor/registry";
import { useApp } from "../store";
import { api } from "./api";

export interface SyncReport {
  changed: string[];
  pushed: number;
  conflicts: number;
  newAttachments: string[];
  recordsChanged: boolean;
}

export const useSync = create<{ folder: string | null; busy: boolean; last: number | null; error: string | null }>(() => ({
  folder: null,
  busy: false,
  last: null,
  error: null,
}));

const MIN_GAP_MS = 30_000;
const POLL_MS = 5 * 60_000;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Brings the UI in line with notes the sync changed on disk (reload open editors, drop panes of deleted notes). */
async function applyReport(r: SyncReport) {
  const app = useApp.getState();
  if (r.recordsChanged && !r.changed.length) await app.refresh();
  if (r.changed.length) {
    const open = new Set(app.panes.map((p) => p.noteId));
    for (const id of r.changed) {
      if (!open.has(id)) continue;
      const exists = await api.summary(id).then(() => true, () => false);
      if (exists) app.bumpReload(id);
      else app.set({ panes: useApp.getState().panes.map((p) => (p.noteId === id ? { ...p, noteId: null } : p)) });
    }
    await app.refresh();
  }
  if (r.conflicts) app.notify(`${r.conflicts} note${r.conflicts === 1 ? "" : "s"} edited on two Macs: both versions kept`);
}

export async function syncNow(): Promise<void> {
  const st = useSync.getState();
  if (!st.folder || st.busy) return;
  useSync.setState({ busy: true, error: null });
  try {
    await flushAll(); // pending typing goes into the database first, so it is part of this pass
    const report = await invoke<SyncReport>("sync_now");
    useSync.setState({ last: Date.now() });
    await applyReport(report);
  } catch (e) {
    useSync.setState({ error: String(e) });
  } finally {
    useSync.setState({ busy: false });
  }
}

export async function setSyncFolder(path: string | null) {
  await invoke("sync_set_folder", { path });
  useSync.setState({ folder: path, error: null, last: null });
  if (path) await syncNow();
}

/** Sync after the app starts, when the window regains focus, a while after local edits, and every few minutes. */
export function initSync(): () => void {
  void invoke<string | null>("sync_folder").then((folder) => {
    useSync.setState({ folder });
    void syncNow();
  });
  const stale = () => Date.now() - (useSync.getState().last ?? 0) > MIN_GAP_MS;
  const onFocus = () => stale() && void syncNow();
  window.addEventListener("focus", onFocus);
  const poll = setInterval(() => void syncNow(), POLL_MS);
  const unsub = useApp.subscribe((s, prev) => {
    if (s.notes === prev.notes || !useSync.getState().folder) return;
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 8000);
  });
  return () => {
    window.removeEventListener("focus", onFocus);
    clearInterval(poll);
    clearTimeout(timer);
    unsub();
  };
}
