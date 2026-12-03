import { Columns2, Focus, Info, List, MoreHorizontal, PanelLeft, Pin, Rows2, X } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useRef, useState } from "react";
import { Editor } from "../editor/Editor";
import { api, type Summary } from "../lib/api";
import { noteMenu } from "../lib/noteActions";
import { MAX_PANES, useApp, type Pane } from "../store";
import { showMenuBelow } from "./ContextMenu";

const PdfViewer = lazy(() => import("./PdfViewer").then((m) => ({ default: m.PdfViewer })));

function PaneHeader({ pane, index, summary }: { pane: Pane; index: number; summary: Summary | null }) {
  const s = useApp();
  const multi = s.panes.length > 1;
  const canSplit = s.panes.length < MAX_PANES;
  return (
    <div className={"pane-head" + (index === 0 && !s.sidebarOpen ? " clear-traffic" : "")} data-tauri-drag-region>
      {index === 0 && (
        <>
          <button className={"icon-btn" + (s.sidebarOpen ? "" : " off")} title="Toggle sidebar (⌥⌘S)" onClick={() => s.set({ sidebarOpen: !s.sidebarOpen })}>
            <PanelLeft size={16} />
          </button>
          <button className={"icon-btn" + (s.listOpen ? "" : " off")} title="Toggle note list (⌥⌘L)" onClick={() => s.set({ listOpen: !s.listOpen })}>
            <List size={16} />
          </button>
        </>
      )}
      <div className="pane-title" data-tauri-drag-region>
        {pane.pdf?.title ?? summary?.title ?? ""}
      </div>
      {summary && (
        <button
          className={"icon-btn hide-multi" + (summary.pinned ? " on" : "")}
          title="Pin"
          onClick={() => void s.setFlag(summary.id, "pinned", !summary.pinned)}
        >
          <Pin size={15} />
        </button>
      )}
      <button className="icon-btn" disabled={!canSplit} title="Split: open another note beside this one (⌘\\)" onClick={() => s.splitPane()}>
        {s.splitDir === "columns" ? <Columns2 size={16} /> : <Rows2 size={16} />}
      </button>
      {summary && (
        <>
          <button className="icon-btn hide-multi" title="Focus mode (⇧⌘F)" onClick={() => s.setFocus(true)}>
            <Focus size={16} />
          </button>
          <button className={"icon-btn hide-multi" + (s.inspectorOpen ? " on" : "")} title="Info, outline, backlinks, history (⇧⌘I)" onClick={() => s.set({ inspectorOpen: !s.inspectorOpen })}>
            <Info size={16} />
          </button>
          <button className="icon-btn" title="More" onClick={(e) => showMenuBelow(e.currentTarget, noteMenu(summary))}>
            <MoreHorizontal size={16} />
          </button>
        </>
      )}
      {(multi || pane.pdf) && (
        <button className="icon-btn" title="Close pane (⌘W)" onClick={() => s.closePane(pane.id)}>
          <X size={16} />
        </button>
      )}
    </div>
  );
}

function PaneView({ pane, index }: { pane: Pane; index: number }) {
  const active = useApp((s) => s.activePane === pane.id);
  const multi = useApp((s) => s.panes.length > 1);
  const notes = useApp((s) => s.notes);
  const token = useApp((s) => (pane.noteId ? s.reloadTokens[pane.noteId] ?? 0 : 0));
  const [summary, setSummary] = useState<Summary | null>(null);

  useEffect(() => {
    if (!pane.noteId) return setSummary(null);
    let stale = false;
    api.summary(pane.noteId).then((x) => !stale && setSummary(x)).catch(() => !stale && setSummary(null));
    return () => {
      stale = true;
    };
  }, [pane.noteId, notes]);

  return (
    <div
      className={"pane" + (active ? " active" : "") + (multi ? " multi" : "")}
      style={pane.weight ? { flexGrow: pane.weight } : undefined}
      onMouseDownCapture={() => !active && useApp.getState().focusPane(pane.id)}>
      <PaneHeader pane={pane} index={index} summary={summary} />
      <div className="pane-body">
        {pane.pdf ? (
          <Suspense fallback={<div className="pane-empty">Opening…</div>}>
            <PdfViewer key={pane.pdf.name} paneId={pane.id} pdf={pane.pdf} />
          </Suspense>
        ) : pane.noteId ? (
          <Editor key={pane.noteId + ":" + token} noteId={pane.noteId} active={active} quiet={pane.quiet} />
        ) : (
          <div className="pane-empty">
            <div>No note open</div>
            <button className="btn" onClick={() => useApp.getState().set({ modal: { type: "quickopen", split: false }, activePane: pane.id })}>
              Open a note… ⌘J
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Draggable divider between two panes; double-click evens the sizes out. */
function Divider({ index, dir }: { index: number; dir: "columns" | "rows" }) {
  const last = useRef(0);
  const pos = (e: React.PointerEvent) => (dir === "columns" ? e.clientX : e.clientY);
  return (
    <div
      className={"pane-divider " + dir}
      role="separator"
      aria-orientation={dir === "columns" ? "vertical" : "horizontal"}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = pos(e);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const box = e.currentTarget.parentElement!.getBoundingClientRect();
        useApp.getState().resizePanes(index, pos(e) - last.current, dir === "columns" ? box.width : box.height);
        last.current = pos(e);
      }}
      onDoubleClick={() => useApp.getState().resetPaneSizes()}
    />
  );
}

export function Panes() {
  const panes = useApp((s) => s.panes);
  const dir = useApp((s) => s.splitDir);
  const focus = useApp((s) => s.focus);
  const active = useApp((s) => s.activePane);
  // Focus mode shows only the active pane; the others (and their layout) come back on exit.
  const visible = focus ? panes.filter((p) => p.id === active) : panes;
  return (
    <main className={"panes " + dir}>
      {visible.map((p, i) => (
        <Fragment key={p.id}>
          {i > 0 && <Divider index={i - 1} dir={dir} />}
          <PaneView pane={p} index={i} />
        </Fragment>
      ))}
    </main>
  );
}
