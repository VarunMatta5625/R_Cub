import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ContextMenuHost } from "./components/ContextMenu";
import { PromptDialog, SetLockDialog } from "./components/Dialogs";
import { FocusChrome } from "./components/FocusChrome";
import { NoteList } from "./components/NoteList";
import { Panes } from "./components/Panes";
import { QuickOpen } from "./components/QuickOpen";
import { Sidebar } from "./components/Sidebar";
import { flushAll } from "./editor/registry";
import { api } from "./lib/api";
import { initNativeMenu } from "./lib/menu";
import { initSync } from "./lib/sync";
import { FONTS, resolveTheme, THEMES, useSettings } from "./lib/settings";
import { selectFirstIfNeeded, useApp } from "./store";

// Rarely-open panels load on first use instead of at startup.
const Inspector = lazy(() => import("./components/Inspector").then((m) => ({ default: m.Inspector })));
const TemplatePicker = lazy(() => import("./components/TemplatePicker").then((m) => ({ default: m.TemplatePicker })));
const NoteTemplatePicker = lazy(() => import("./components/NoteTemplatePicker").then((m) => ({ default: m.NoteTemplatePicker })));
const CropDialog = lazy(() => import("./components/CropDialog").then((m) => ({ default: m.CropDialog })));
const ReviewModal = lazy(() => import("./components/ReviewModal").then((m) => ({ default: m.ReviewModal })));
const SettingsModal = lazy(() => import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })));

const WIDTHS = { narrow: "540px", medium: "680px", wide: "860px", full: "100%" } as const;

function Resizer({ onDrag }: { onDrag: (dx: number) => void }) {
  const last = useRef(0);
  return (
    <div
      className="resizer"
      onPointerDown={(e) => {
        last.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        onDrag(e.clientX - last.current);
        last.current = e.clientX;
      }}
    />
  );
}

function activeNote() {
  const s = useApp.getState();
  return s.panes.find((p) => p.id === s.activePane)?.noteId ?? null;
}

function onKeyDown(e: KeyboardEvent) {
  if (!e.metaKey || e.ctrlKey) return;
  const s = useApp.getState();
  const run = (fn: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };
  const plain = !e.shiftKey && !e.altKey;
  switch (e.code) {
    case "KeyN":
      if (plain) return run(() => void s.newNote());
      if (e.shiftKey && !e.altKey) return run(() => void s.newNote({ split: true }));
      break;
    case "KeyJ":
      if (plain) return run(() => s.set({ modal: { type: "quickopen", split: false } }));
      break;
    case "KeyF":
      if (plain) return run(() => (document.getElementById("search") as HTMLInputElement | null)?.focus());
      if (e.shiftKey && !e.altKey) return run(() => s.setFocus(!s.focus));
      break;
    case "Backslash":
      if (plain) return run(() => s.splitPane());
      if (e.shiftKey && !e.altKey) return run(() => s.toggleSplitDir());
      break;
    case "KeyW":
      // Like a Mac sheet: ⌘W dismisses an open dialog first, then closes the pane.
      if (plain && s.modal) return run(() => s.set({ modal: null }));
      if (plain && s.panes.length > 1) return run(() => s.closePane());
      break;
    case "Comma":
      if (plain) return run(() => s.set({ modal: { type: "settings" } }));
      break;
    case "KeyR":
      if (e.altKey && !e.shiftKey) return run(() => s.set({ modal: { type: "review" } }));
      break;
    case "KeyI":
      if (e.shiftKey && !e.altKey) return run(() => s.set({ inspectorOpen: !s.inspectorOpen }));
      break;
    case "KeyS":
      if (e.altKey && !e.shiftKey) return run(() => s.set({ sidebarOpen: !s.sidebarOpen }));
      break;
    case "KeyL":
      if (e.altKey && !e.shiftKey) return run(() => s.set({ listOpen: !s.listOpen }));
      break;
    case "ArrowLeft":
      if (e.altKey && !e.shiftKey) return run(() => s.cyclePane(-1));
      break;
    case "ArrowRight":
      if (e.altKey && !e.shiftKey) return run(() => s.cyclePane(1));
      break;
    case "KeyP":
      if (e.shiftKey && !e.altKey) {
        const id = activeNote();
        if (id) return run(() => void api.summary(id).then((n) => s.setFlag(id, "pinned", !n.pinned)));
      }
      break;
    case "KeyT":
      if (e.shiftKey && !e.altKey) {
        const id = activeNote();
        if (id) return run(() => s.set({ modal: { type: "templates", noteId: id } }));
      }
      break;
    case "Backspace":
      if (e.shiftKey && !e.altKey) {
        const id = activeNote();
        if (id) return run(() => void api.summary(id).then((n) => s.setFlag(id, "trashed", !n.trashed)));
      }
      break;
  }
}

export default function App() {
  const st = useSettings();
  const focus = useApp((s) => s.focus);
  const sidebarOpen = useApp((s) => s.sidebarOpen);
  const listOpen = useApp((s) => s.listOpen);
  const inspectorOpen = useApp((s) => s.inspectorOpen);
  const modal = useApp((s) => s.modal);
  const toast = useApp((s) => s.toast);
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);

  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const h = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);

  const theme = resolveTheme(st, systemDark);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.mode = THEMES.find((t) => t.id === theme)?.dark ? "dark" : "light";
  }, [theme]);

  // Keep the native window chrome (title bar, sidebar vibrancy) in step with the chosen appearance.
  useEffect(() => {
    void getCurrentWindow()
      .setTheme(st.appearance === "auto" ? null : st.appearance)
      .catch(() => {});
  }, [st.appearance]);

  // Mac conventions: dim selections when the window is inactive, save when focus leaves, native menu bar.
  useEffect(() => {
    const sync = () => document.body.classList.toggle("inactive", !document.hasFocus());
    const onBlur = () => {
      sync();
      void flushAll();
    };
    sync();
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", sync);
    const menu = initNativeMenu();
    const stopSync = initSync();
    return () => {
      stopSync();
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", sync);
      void menu.then((off) => off());
    };
  }, []);

  // Restore the saved layout (drop panes whose note no longer exists) and load the lists.
  useEffect(() => {
    const s = useApp.getState();
    void Promise.all(
      s.panes.map((p) => (p.noteId ? api.summary(p.noteId).then(() => p, () => ({ ...p, noteId: null })) : p)),
    ).then((panes) => {
      s.set({ panes });
      return s.refresh();
    }).then(() => selectFirstIfNeeded());
    const un = listen("quick-new", () => {
      const a = useApp.getState();
      if (["trash", "archive", "locked"].includes(a.view)) a.setView("notes");
      void a.newNote();
    });
    const meta = (e: KeyboardEvent) => document.body.classList.toggle("meta-down", e.metaKey);
    window.addEventListener("keydown", meta);
    window.addEventListener("keyup", meta);
    window.addEventListener("blur", () => document.body.classList.remove("meta-down"));
    window.addEventListener("keydown", onKeyDown, true);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const a = useApp.getState();
      if (a.modal) a.set({ modal: null });
      else if (a.focus) a.setFocus(false);
    };
    window.addEventListener("keydown", esc);
    return () => {
      void un.then((f) => f());
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("keydown", meta);
      window.removeEventListener("keyup", meta);
    };
  }, []);

  const editorFont = focus && st.focusFont !== "same" ? st.focusFont : st.font;
  const vars = {
    "--font-editor": FONTS[editorFont].css,
    "--font-size": `${st.fontSize}px`,
    "--line-height": String(st.lineHeight),
    "--content-width": WIDTHS[st.width],
    "--sidebar-w": `${st.sidebarWidth}px`,
    "--list-w": `${st.listWidth}px`,
  } as React.CSSProperties;

  return (
    <div className={"app" + (focus ? " focus" : "") + (focus && st.typewriter ? " typewriter" : "") + (st.syntaxHighlight ? " pos-on" : "")} style={vars}>
      {!focus && sidebarOpen && (
        <>
          <Sidebar />
          <Resizer onDrag={(dx) => st.set({ sidebarWidth: Math.min(380, Math.max(180, st.sidebarWidth + dx)) })} />
        </>
      )}
      {!focus && listOpen && (
        <>
          <NoteList />
          <Resizer onDrag={(dx) => st.set({ listWidth: Math.min(520, Math.max(240, st.listWidth + dx)) })} />
        </>
      )}
      <Panes />
      {!focus && inspectorOpen && (
        <Suspense fallback={null}>
          <Inspector />
        </Suspense>
      )}
      {focus && (
        <>
          <div className="focus-drag" data-tauri-drag-region />
          <FocusChrome />
        </>
      )}
      <ContextMenuHost />
      {modal?.type === "settings" && (
        <Suspense fallback={null}>
          <SettingsModal />
        </Suspense>
      )}
      {modal?.type === "quickopen" && <QuickOpen split={modal.split} />}
      {modal?.type === "templates" && (
        <Suspense fallback={null}>
          <TemplatePicker noteId={modal.noteId} />
        </Suspense>
      )}
      {modal?.type === "noteTemplates" && (
        <Suspense fallback={null}>
          <NoteTemplatePicker />
        </Suspense>
      )}
      {modal?.type === "crop" && (
        <Suspense fallback={null}>
          <CropDialog name={modal.name} noteId={modal.noteId} onDone={modal.onDone} />
        </Suspense>
      )}
      {modal?.type === "review" && (
        <Suspense fallback={null}>
          <ReviewModal noteId={modal.noteId} />
        </Suspense>
      )}
      {modal?.type === "setLock" && <SetLockDialog noteId={modal.noteId} />}
      {modal?.type === "prompt" && <PromptDialog {...modal} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
