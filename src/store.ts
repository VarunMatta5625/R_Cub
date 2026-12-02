import { create } from "zustand";
import { api, type Counts, type Summary, type TagPair, type ViewKind } from "./lib/api";
import { analyze } from "./lib/parse";

export interface Pane {
  id: string;
  noteId: string | null;
  /** Relative size along the split axis (default 1). Dragging a divider changes it; split/close reset it. */
  weight?: number;
}
export type SplitDir = "columns" | "rows";
export const MAX_PANES = 4;

export type Modal =
  | { type: "settings" }
  | { type: "quickopen"; split: boolean }
  | { type: "setLock"; noteId: string }
  | { type: "templates"; noteId: string }
  | { type: "crop"; name: string; onDone: (newName: string, scale: number) => void }
  | { type: "prompt"; title: string; label: string; initial: string; confirm: string; onSubmit: (value: string) => void }
  | null;

interface App {
  view: ViewKind;
  tag: string | undefined;
  query: string;
  notes: Summary[];
  /** How many rows of the list are requested from the backend; grows as the list is scrolled. */
  listLimit: number;
  counts: Counts;
  tagPairs: TagPair[];
  panes: Pane[];
  activePane: string;
  splitDir: SplitDir;
  focus: boolean;
  sidebarOpen: boolean;
  listOpen: boolean;
  inspectorOpen: boolean;
  /** Session-only passwords of unlocked notes. Cleared when a note leaves its pane. */
  passwords: Record<string, string>;
  reloadTokens: Record<string, number>;
  modal: Modal;
  toast: string | null;

  refresh: () => Promise<void>;
  refreshSoon: () => void;
  loadMore: () => void;
  setView: (view: ViewKind, tag?: string) => void;
  setQuery: (q: string) => void;
  openNote: (id: string, opts?: { split?: boolean }) => void;
  newNote: (opts?: { split?: boolean; body?: string }) => Promise<void>;
  splitPane: () => void;
  closePane: (id?: string) => void;
  focusPane: (id: string) => void;
  cyclePane: (delta: number) => void;
  /** Moves the divider after pane `index` by `deltaPx`; `containerPx` is the panes' size along the split axis. */
  resizePanes: (index: number, deltaPx: number, containerPx: number) => void;
  resetPaneSizes: () => void;
  toggleSplitDir: () => void;
  setFlag: (id: string, flag: "pinned" | "archived" | "trashed", value: boolean) => Promise<void>;
  deleteForever: (id: string) => Promise<void>;
  bumpReload: (id: string) => void;
  setPassword: (id: string, pw: string | null) => void;
  setFocus: (on: boolean) => void;
  set: (patch: Partial<App>) => void;
  notify: (msg: string) => void;
}

export const PAGE_SIZE = 80;
const uid = () => crypto.randomUUID();
const MIN_PANE_PX = { columns: 220, rows: 140 };
const equalSizes = (panes: Pane[]): Pane[] => panes.map(({ weight: _w, ...p }) => p);

const sameSummary = (a: Summary, b: Summary) =>
  a.updatedAt === b.updatedAt &&
  a.title === b.title &&
  a.snippet === b.snippet &&
  a.pinned === b.pinned &&
  a.locked === b.locked &&
  a.archived === b.archived &&
  a.trashed === b.trashed &&
  a.hasTodo === b.hasTodo &&
  a.tags.length === b.tags.length &&
  a.tags.every((t, i) => t === b.tags[i]);

/** Reuses previous row objects when nothing changed, so memoised rows and effects skip work after a refresh. */
function shareRows(prev: Summary[], next: Summary[]): Summary[] {
  const old = new Map(prev.map((n) => [n.id, n]));
  let changed = prev.length !== next.length;
  const out = next.map((n, i) => {
    const p = old.get(n.id);
    const row = p && sameSummary(p, n) ? p : n;
    if (prev[i] !== row) changed = true;
    return row;
  });
  return changed ? out : prev;
}

const keepIfEqual = <T,>(prev: T, next: T): T => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
const LAYOUT_KEY = "cub-layout";

function loadLayout(): Pick<App, "panes" | "activePane" | "splitDir"> {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null");
    if (raw?.panes?.length) return raw;
  } catch {
    /* fall through */
  }
  const id = uid();
  return { panes: [{ id, noteId: null }], activePane: id, splitDir: "columns" };
}

let refreshSeq = 0;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useApp = create<App>((set, get) => ({
  view: "notes",
  tag: undefined,
  query: "",
  notes: [],
  listLimit: PAGE_SIZE,
  counts: { notes: 0, todo: 0, untagged: 0, archive: 0, trash: 0, locked: 0 },
  tagPairs: [],
  ...loadLayout(),
  focus: false,
  sidebarOpen: true,
  listOpen: true,
  inspectorOpen: false,
  passwords: {},
  reloadTokens: {},
  modal: null,
  toast: null,

  refresh: async () => {
    const seq = ++refreshSeq;
    const { view, tag, query, listLimit } = get();
    const [notes, counts, tagPairs] = await Promise.all([api.list({ view, tag, query, limit: listLimit }), api.counts(), api.tagPairs()]);
    if (seq !== refreshSeq) return;
    const cur = get();
    const patch: Partial<App> = {};
    const nextNotes = shareRows(cur.notes, notes);
    if (nextNotes !== cur.notes) patch.notes = nextNotes;
    const nextCounts = keepIfEqual(cur.counts, counts);
    if (nextCounts !== cur.counts) patch.counts = nextCounts;
    const nextPairs = keepIfEqual(cur.tagPairs, tagPairs);
    if (nextPairs !== cur.tagPairs) patch.tagPairs = nextPairs;
    if (Object.keys(patch).length) set(patch);
  },

  loadMore: () => {
    const { notes, listLimit } = get();
    if (notes.length < listLimit) return; // the last page came back short: nothing more to load
    set({ listLimit: listLimit + PAGE_SIZE });
    void get().refresh();
  },

  refreshSoon: () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void get().refresh(), 150);
  },

  setView: (view, tag) => {
    set({ view, tag, query: "", listLimit: PAGE_SIZE });
    void get()
      .refresh()
      .then(() => selectFirstIfNeeded());
  },

  setQuery: (query) => {
    set({ query, listLimit: PAGE_SIZE });
    void get()
      .refresh()
      .then(() => selectFirstIfNeeded());
  },

  openNote: (id, opts) => {
    const { panes, activePane } = get();
    const existing = panes.find((p) => p.noteId === id);
    if (existing) return set({ activePane: existing.id });
    if (opts?.split && panes.length < MAX_PANES) {
      const pane = { id: uid(), noteId: id };
      const at = panes.findIndex((p) => p.id === activePane) + 1;
      return set({ panes: equalSizes([...panes.slice(0, at), pane, ...panes.slice(at)]), activePane: pane.id });
    }
    set({ panes: panes.map((p) => (p.id === activePane ? { ...p, noteId: id } : p)) });
  },

  newNote: async (opts) => {
    const { view, tag } = get();
    const body = opts?.body ?? (view === "tag" && tag ? `\n\n#${tag}` : "");
    const note = await api.create(body, analyze(body));
    await get().refresh();
    get().openNote(note.id, opts);
  },

  splitPane: () => {
    const { panes, activePane } = get();
    if (panes.length >= MAX_PANES) return get().notify(`At most ${MAX_PANES} panes`);
    const pane = { id: uid(), noteId: null };
    const at = panes.findIndex((p) => p.id === activePane) + 1;
    set({ panes: equalSizes([...panes.slice(0, at), pane, ...panes.slice(at)]), activePane: pane.id, modal: { type: "quickopen", split: false } });
  },

  closePane: (id) => {
    const { panes, activePane } = get();
    const target = id ?? activePane;
    if (panes.length === 1) return set({ panes: [{ ...panes[0], noteId: null }] });
    const idx = panes.findIndex((p) => p.id === target);
    const next = equalSizes(panes.filter((p) => p.id !== target));
    set({ panes: next, activePane: target === activePane ? next[Math.max(0, idx - 1)].id : activePane });
  },

  focusPane: (id) => set({ activePane: id }),

  cyclePane: (delta) => {
    const { panes, activePane } = get();
    const i = panes.findIndex((p) => p.id === activePane);
    set({ activePane: panes[(i + delta + panes.length) % panes.length].id });
  },

  resizePanes: (index, deltaPx, containerPx) => {
    const { panes, splitDir } = get();
    const a = panes[index];
    const b = panes[index + 1];
    if (!a || !b || containerPx <= 0) return;
    const total = panes.reduce((n, p) => n + (p.weight ?? 1), 0);
    const perPx = total / containerPx;
    // Never demand more than 60% of an even share, or narrow windows would invert the clamp.
    const min = Math.min(MIN_PANE_PX[splitDir], (containerPx / panes.length) * 0.6) * perPx;
    const wa = a.weight ?? 1;
    const wb = b.weight ?? 1;
    const dw = Math.min(Math.max(deltaPx * perPx, min - wa), wb - min);
    if (!dw) return;
    set({ panes: panes.map((p, i) => (i === index ? { ...p, weight: wa + dw } : i === index + 1 ? { ...p, weight: wb - dw } : p)) });
  },

  resetPaneSizes: () => set((s) => ({ panes: equalSizes(s.panes) })),

  toggleSplitDir: () => set((s) => ({ splitDir: s.splitDir === "columns" ? "rows" : "columns" })),

  setFlag: async (id, flag, value) => {
    await api.setFlag(id, flag, value);
    if ((flag === "trashed" || flag === "archived") && value) clearFromPanes(id);
    await get().refresh();
  },

  deleteForever: async (id) => {
    await api.remove(id);
    clearFromPanes(id);
    await get().refresh();
  },

  bumpReload: (id) => set((s) => ({ reloadTokens: { ...s.reloadTokens, [id]: (s.reloadTokens[id] ?? 0) + 1 } })),

  setPassword: (id, pw) =>
    set((s) => {
      const passwords = { ...s.passwords };
      if (pw === null) delete passwords[id];
      else passwords[id] = pw;
      return { passwords };
    }),

  setFocus: (on) => set({ focus: on }),
  set: (patch) => set(patch),

  notify: (msg) => {
    set({ toast: msg });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), 3500);
  },
}));

function clearFromPanes(id: string) {
  const s = useApp.getState();
  s.set({ panes: s.panes.map((p) => (p.noteId === id ? { ...p, noteId: null } : p)) });
}

export function selectFirstIfNeeded() {
  const { notes, panes, activePane, openNote } = useApp.getState();
  const current = panes.find((p) => p.id === activePane)?.noteId;
  if (current && notes.some((n) => n.id === current)) return;
  if (notes[0]) openNote(notes[0].id);
}

useApp.subscribe((s, prev) => {
  if (s.panes !== prev.panes || s.activePane !== prev.activePane || s.splitDir !== prev.splitDir) {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ panes: s.panes, activePane: s.activePane, splitDir: s.splitDir }));
  }
});
