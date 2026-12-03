// Reading and annotating a PDF beside the note it belongs to.

import { Download, Link, List, Minus, PanelLeft, Plus, Redo2, Undo2 } from "lucide-react";
import type { PageViewport } from "pdfjs-dist";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { insertInto } from "../editor/registry";
import { api } from "../lib/api";
import { drawCanvas, drawSvg, hitTest, loadMarks, MARK_COLORS, mergeLines, onMarksChanged, putMark, shapesFor, type Mark, type MarkKind, type Marks } from "../lib/marks";
import { loadPdf, pdfjs, renderPage, whenVisible } from "../lib/pdf";
import { exportAnnotated } from "../lib/pdfAttach";
import { formatPages, pdfUrl } from "../lib/pdfEmbed";
import { useApp, type PdfPane } from "../store";
import { showMenuAt } from "./ContextMenu";

type Tool = MarkKind | "snip" | null;
const TOOLS: [Exclude<Tool, null>, string, string][] = [
  ["highlight", "Highlight", "Highlight the selected text (H)"],
  ["underline", "Underline", "Underline the selected text (U)"],
  ["arrow", "Arrow", "Drag to draw an arrow (A)"],
  ["box", "Box", "Drag to draw a box (B)"],
  ["snip", "Snip", "Drag over part of a page to put it in the note as a picture"],
];
type Rect = [number, number, number, number];

const notify = (m: string) => useApp.getState().notify(m);
const addToNote = (noteId: string, markdown: string) => {
  if (!insertInto(noteId, markdown)) notify("Open the note beside the PDF first");
};

/** The words of the current note search, so the PDF can open where they are. */
function searchTerm(): string {
  const words = useApp.getState().query.split(/\s+/).filter((w) => w && !/^[-#@"]/.test(w));
  return words.sort((a, b) => b.length - a.length)[0] ?? "";
}

interface PageProps {
  name: string;
  n: number;
  width: number;
  /** Height / width. */
  shape: number;
  marks: Marks;
  selected: string | null;
  tool: Tool;
  color: string;
  query: string;
  onViewport: (n: number, v: PageViewport) => void;
  onDrag: (n: number, from: [number, number], to: [number, number]) => void;
}

function Page({ name, n, width, shape, marks, selected, tool, color, query, onViewport, onDrag }: PageProps) {
  const box = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const preview = useRef<SVGSVGElement>(null);
  const [viewport, setViewport] = useState<PageViewport | null>(null);
  const [textReady, setTextReady] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    let layer: { cancel: () => void } | null = null;
    const stop = whenVisible(box.current!, () => {
      void (async () => {
        const { canvas, viewport } = await renderPage(name, n, width);
        if (stale) return;
        paper.current!.replaceChildren(canvas);
        setViewport(viewport);
        onViewport(n, viewport);
        const [lib, doc] = await Promise.all([pdfjs(), loadPdf(name)]);
        const page = await doc.getPage(n);
        if (stale) return;
        const container = text.current!;
        container.replaceChildren();
        const t = new lib.TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
        layer = t;
        await t.render();
        if (!stale) setTextReady((v) => v + 1);
      })().catch((e) => !stale && setError(String(e?.message ?? e)));
    });
    return () => {
      stale = true;
      stop();
      layer?.cancel();
    };
  }, [name, n, width, onViewport]);

  useEffect(() => {
    if (viewport && svg.current) drawSvg(svg.current, shapesFor(marks, n, viewport), selected);
  }, [marks, selected, viewport, n]);

  useEffect(() => {
    const q = query.toLowerCase();
    text.current?.querySelectorAll<HTMLElement>("span").forEach((s) => s.classList.toggle("pdf-hit", !!q && (s.textContent ?? "").toLowerCase().includes(q)));
  }, [query, textReady]);

  const at = (e: React.PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [Math.min(r.width, Math.max(0, e.clientX - r.left)), Math.min(r.height, Math.max(0, e.clientY - r.top))];
  };
  const start = useRef<[number, number] | null>(null);
  const dragging = tool === "arrow" || tool === "box" || tool === "snip";

  const show = (a: [number, number], b: [number, number] | null) => {
    if (!preview.current) return;
    if (!b) return preview.current.replaceChildren();
    const identity = { scale: viewport?.scale ?? 1, convertToViewportPoint: (x: number, y: number) => [x, y] };
    const draft: Mark = { page: n, kind: tool === "arrow" ? "arrow" : "box", color: tool === "snip" ? "#888888" : color, from: a, to: b, rects: [[...a, ...b]], at: 0 };
    drawSvg(preview.current, shapesFor([["draft", draft]], n, identity));
  };

  return (
    <div
      ref={box}
      className={"pdf-page" + (dragging ? " drawing" : "")}
      data-page={n}
      style={{ width, height: Math.round(width * shape), ["--total-scale-factor" as string]: viewport?.scale ?? 1, ["--scale-round-x" as string]: "1px", ["--scale-round-y" as string]: "1px" }}
    >
      <div ref={paper} />
      <div ref={text} className="textLayer" />
      <svg ref={svg} className="pdf-marks" />
      {dragging && (
        <div
          className="pdf-draw"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = at(e);
          }}
          onPointerMove={(e) => start.current && show(start.current, at(e))}
          onPointerUp={(e) => {
            const from = start.current;
            start.current = null;
            if (!from) return;
            const to = at(e);
            show(from, null);
            if (Math.hypot(to[0] - from[0], to[1] - from[1]) > 6) onDrag(n, from, to);
          }}
          onPointerCancel={() => {
            start.current = null;
            show([0, 0], null);
          }}
        >
          <svg ref={preview} className="pdf-marks" />
        </div>
      )}
      {error && <div className="pdf-page-error">{error}</div>}
    </div>
  );
}

function Thumb({ name, n, shape, current, checked, onOpen, onCheck }: { name: string; n: number; shape: number; current: boolean; checked: boolean; onOpen: () => void; onCheck: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      whenVisible(box.current!, () => {
        void renderPage(name, n, 96).then(({ canvas }) => box.current?.replaceChildren(canvas), () => {});
      }),
    [name, n],
  );
  return (
    <div className={"pdf-thumb" + (current ? " current" : "")}>
      <div ref={box} className="pdf-thumb-img" style={{ width: 96, height: Math.round(96 * shape) }} onClick={onOpen} />
      <label>
        <input type="checkbox" checked={checked} onChange={onCheck} /> {n}
      </label>
    </div>
  );
}

interface Change {
  id: string;
  before: Mark | null;
  after: Mark | null;
}

export function PdfViewer({ pdf }: { paneId: string; pdf: PdfPane }) {
  const { name, title, noteId } = pdf;
  /** Height / width of every page; empty until the document is open. */
  const [shapes, setShapes] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [fit, setFit] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  const [jumpText, setJumpText] = useState("");
  const [thumbs, setThumbs] = useState(false);
  const [list, setList] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const [tool, setTool] = useState<Tool>(null);
  const [color, setColor] = useState(MARK_COLORS[0]);
  const [marks, setMarks] = useState<Marks>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState(searchTerm);
  const [texts, setTexts] = useState<string[] | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const viewports = useRef(new Map<number, PageViewport>());
  const undo = useRef<Change[]>([]);
  const redo = useRef<Change[]>([]);
  const jumped = useRef(-1);

  const count = shapes.length;
  const width = Math.round(fit * zoom);

  useEffect(() => {
    let stale = false;
    loadPdf(name)
      .then(async (doc) => {
        const all = await Promise.all(
          Array.from({ length: doc.numPages }, async (_, i) => {
            const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
            return v.height / v.width;
          }),
        );
        if (!stale) setShapes(all);
      })
      .catch((e) => !stale && setError(String(e?.message ?? e)));
    return () => {
      stale = true;
    };
  }, [name]);

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let timer: ReturnType<typeof setTimeout>;
    const measure = () => setFit(Math.max(200, Math.min(900, box.clientWidth - 28)));
    measure();
    // Pages are redrawn only once the size settles, not on every frame of a divider drag.
    const seen = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, 150);
    });
    seen.observe(box);
    return () => {
      seen.disconnect();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const refresh = () => void loadMarks(name).then(setMarks, (e) => notify(String(e)));
    refresh();
    return onMarksChanged((n) => n === name && refresh());
  }, [name]);

  /** The page at the top of the view and how far into it, which survives the pages changing size. */
  const spot = useRef<{ page: number; into: number } | null>(null);
  useLayoutEffect(() => {
    const box = scroller.current;
    const at = spot.current;
    const el = at && box?.querySelector<HTMLElement>(`.pdf-page[data-page="${at.page}"]`);
    if (box && at && el) box.scrollTop = el.offsetTop + at.into * el.offsetHeight;
  }, [width]);

  const goTo = useCallback((page: number, offset = 0) => {
    const box = scroller.current;
    const el = box?.querySelector<HTMLElement>(`.pdf-page[data-page="${page}"]`);
    if (box && el) box.scrollTop = el.offsetTop + offset - 10;
    setCurrent(page);
  }, []);

  // ---- find -------------------------------------------------------------------------------
  useEffect(() => {
    if (!query || texts || !count) return;
    let stale = false;
    void loadPdf(name).then(async (doc) => {
      const all = await Promise.all(
        Array.from({ length: count }, async (_, i) => {
          const content = await (await doc.getPage(i + 1)).getTextContent();
          return content.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? " " : "") : "")).join("").toLowerCase();
        }),
      );
      if (!stale) setTexts(all);
    });
    return () => {
      stale = true;
    };
  }, [query, texts, count, name]);

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q && texts ? texts.flatMap((t, i) => (t.includes(q) ? [i + 1] : [])) : [];
  }, [query, texts]);

  const nextHit = (step: number) => {
    if (!hits.length) return;
    const after = step > 0 ? hits.find((p) => p > current) ?? hits[0] : [...hits].reverse().find((p) => p < current) ?? hits[hits.length - 1];
    goTo(after);
  };

  useEffect(() => {
    if (pdf.search || pdf.page === null) setQuery((q) => searchTerm() || q);
  }, [pdf.jump, pdf.search, pdf.page]);

  // First opening, or opened again from a link: go to the page asked for, else the first one matching the search.
  useEffect(() => {
    if (!count || !fit || jumped.current === pdf.jump) return;
    const searching = (pdf.page === null || pdf.search) && searchTerm();
    if (searching && !texts) return;
    jumped.current = pdf.jump;
    const page = Math.min(count, (searching ? hits[0] : undefined) ?? pdf.page ?? 1);
    requestAnimationFrame(() => goTo(page));
    root.current?.focus();
  }, [count, fit, texts, hits, pdf.jump, pdf.page, pdf.search, goTo]);

  // ---- annotations ------------------------------------------------------------------------
  const apply = async (changes: Change[], direction: "before" | "after") => {
    try {
      for (const c of changes) await putMark(name, c.id, c[direction]);
    } catch (e) {
      notify("Could not save the annotation: " + e);
    }
  };
  const change = (c: Change[]) => {
    if (!c.length) return;
    undo.current.push(...c);
    redo.current = [];
    void apply(c, "after");
  };
  const add = (mark: Omit<Mark, "at" | "color">) => change([{ id: crypto.randomUUID(), before: null, after: { ...mark, color, at: Date.now() } }]);
  const remove = (id: string) => {
    const mark = marks.find(([m]) => m === id)?.[1];
    if (mark) change([{ id, before: mark, after: null }]);
    setSelected(null);
  };
  const step = (from: React.RefObject<Change[]>, to: React.RefObject<Change[]>, direction: "before" | "after") => {
    const c = from.current.pop();
    if (!c) return;
    to.current.push(c);
    void apply([c], direction);
  };

  /** Turns the selected text into highlights or underlines. False if nothing was selected. */
  const markSelection = (kind: "highlight" | "underline"): boolean => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !scroller.current?.contains(selection.anchorNode)) return false;
    const range = selection.getRangeAt(0);
    const quoted = selection.toString().replace(/\s+/g, " ").trim();
    const changes: Change[] = [];
    for (const page of scroller.current.querySelectorAll<HTMLElement>(".pdf-page")) {
      const layer = page.querySelector(".textLayer");
      const n = Number(page.dataset.page);
      const view = viewports.current.get(n);
      if (!layer || !view || !range.intersectsNode(layer)) continue;
      const origin = page.getBoundingClientRect();
      const rects: Rect[] = [];
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) continue;
        const part = document.createRange();
        part.selectNodeContents(node);
        if (node === range.startContainer) part.setStart(node, range.startOffset);
        if (node === range.endContainer) part.setEnd(node, range.endOffset);
        for (const r of part.getClientRects()) rects.push([r.left - origin.left, r.top - origin.top, r.right - origin.left, r.bottom - origin.top]);
      }
      const lines = mergeLines(rects).map(([l, t, r, b]) => [...view.convertToPdfPoint(l, t), ...view.convertToPdfPoint(r, b)] as Rect);
      if (lines.length) changes.push({ id: crypto.randomUUID(), before: null, after: { page: n, kind, color, rects: lines, text: quoted, at: Date.now() } });
    }
    change(changes);
    selection.removeAllRanges();
    return changes.length > 0;
  };

  const pickTool = (t: Exclude<Tool, null>) => {
    // With text selected, Highlight and Underline act on it at once, as in Preview.
    if ((t === "highlight" || t === "underline") && markSelection(t)) return;
    setTool((cur) => (cur === t ? null : t));
  };

  const snip = async (n: number, from: [number, number], to: [number, number]) => {
    const view = viewports.current.get(n);
    const canvas = scroller.current?.querySelector<HTMLCanvasElement>(`.pdf-page[data-page="${n}"] canvas`);
    if (!view || !canvas) return;
    const ratio = canvas.width / view.width;
    const [x, y] = [Math.min(from[0], to[0]), Math.min(from[1], to[1])];
    const [w, h] = [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])];
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext("2d")!.drawImage(canvas, 0, 0);
    drawCanvas(copy, shapesFor(marks, n, view), ratio);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(w * ratio));
    out.height = Math.max(1, Math.round(h * ratio));
    out.getContext("2d")!.drawImage(copy, x * ratio, y * ratio, w * ratio, h * ratio, 0, 0, out.width, out.height);
    try {
      const att = await api.saveAttachment(out.toDataURL("image/png").split(",")[1], "png", noteId);
      addToNote(noteId, `![p. ${n}|${Math.round(Math.min(560, w))}](att:${att})`);
    } catch (e) {
      notify("Could not save the picture: " + e);
    }
  };

  const onDrag = (n: number, from: [number, number], to: [number, number]) => {
    if (tool === "snip") return void snip(n, from, to);
    const view = viewports.current.get(n);
    if (!view) return;
    const a = view.convertToPdfPoint(from[0], from[1]) as [number, number];
    const b = view.convertToPdfPoint(to[0], to[1]) as [number, number];
    if (tool === "arrow") add({ page: n, kind: "arrow", from: a, to: b });
    else if (tool === "box") add({ page: n, kind: "box", rects: [[...a, ...b]] });
  };

  const markAt = (e: React.MouseEvent): string | null => {
    const page = (e.target as HTMLElement).closest<HTMLElement>(".pdf-page");
    const view = page && viewports.current.get(Number(page.dataset.page));
    if (!page || !view) return null;
    const r = page.getBoundingClientRect();
    return hitTest(shapesFor(marks, Number(page.dataset.page), view), e.clientX - r.left, e.clientY - r.top);
  };

  const quote = (m: Mark) => {
    const link = `[p. ${m.page}${m.text ? "" : ", " + m.kind}](${pdfUrl({ name, page: m.page })})`;
    addToNote(noteId, m.text ? `> ${m.text}\n> ${link}` : link);
  };

  const onViewport = useCallback((n: number, v: PageViewport) => void viewports.current.set(n, v), []);

  return (
    <div
      className="pdfv"
      ref={root}
      tabIndex={-1}
      onKeyDown={(e) => {
        const typing = (e.target as HTMLElement).tagName === "INPUT";
        if (e.metaKey && e.altKey && e.code === "KeyF") {
          e.preventDefault();
          root.current?.querySelector<HTMLInputElement>(".pdfv-find")?.focus();
        } else if (e.metaKey && !e.altKey && e.code === "KeyZ" && !typing) {
          e.preventDefault();
          if (e.shiftKey) step(redo, undo, "after");
          else step(undo, redo, "before");
        } else if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
        else if (e.key === "Escape" && (tool || selected)) {
          e.preventDefault();
          setTool(null);
          setSelected(null);
        } else if ((e.key === "Backspace" || e.key === "Delete") && selected) {
          e.preventDefault();
          remove(selected);
        } else {
          const t = ({ h: "highlight", u: "underline", a: "arrow", b: "box" } as const)[e.key.toLowerCase() as "h"];
          if (t) pickTool(t);
        }
      }}
    >
      <div className="pdfv-bar">
        <button className={"icon-btn" + (thumbs ? " on" : "")} title="Thumbnails" onClick={() => setThumbs(!thumbs)}>
          <PanelLeft size={15} />
        </button>
        <span className="pdfv-group">
          <input
            className="pdfv-page-input"
            aria-label="Page"
            value={jumpText || String(current)}
            onChange={(e) => setJumpText(e.target.value)}
            onBlur={() => setJumpText("")}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              const p = Number(jumpText);
              if (p >= 1 && p <= count) goTo(Math.floor(p));
              setJumpText("");
            }}
          />
          <span className="muted">/ {count || "…"}</span>
        </span>
        <span className="pdfv-group">
          <button className="icon-btn" title="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>
            <Minus size={15} />
          </button>
          <button className="pdfv-zoom" title="Fit to width" onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button className="icon-btn" title="Zoom in" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
            <Plus size={15} />
          </button>
        </span>
        <span className="pdfv-group">
          <input
            className="pdfv-find"
            placeholder="Find"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") nextHit(e.shiftKey ? -1 : 1);
              if (e.key === "Escape") {
                setQuery("");
                root.current?.focus();
              }
            }}
          />
          {query && <span className="muted pdfv-hits">{!texts ? "…" : hits.length ? `${hits.length} page${hits.length === 1 ? "" : "s"}` : "none"}</span>}
        </span>
        <span className="pdfv-group">
          {TOOLS.map(([t, label, hint]) => (
            // Not taking focus keeps the text selection alive.
            <button key={t} className={"pdfv-tool" + (tool === t ? " on" : "")} title={hint} onMouseDown={(e) => e.preventDefault()} onClick={() => pickTool(t)}>
              {label}
            </button>
          ))}
        </span>
        <span className="pdfv-group">
          {MARK_COLORS.map((c) => (
            <button key={c} className={"pdfv-color" + (c === color ? " on" : "")} style={{ background: c }} title="Annotation colour" onMouseDown={(e) => e.preventDefault()} onClick={() => setColor(c)} />
          ))}
        </span>
        <span className="pdfv-group">
          <button className="icon-btn" title="Undo (⌘Z)" onClick={() => step(undo, redo, "before")}>
            <Undo2 size={15} />
          </button>
          <button className="icon-btn" title="Redo (⇧⌘Z)" onClick={() => step(redo, undo, "after")}>
            <Redo2 size={15} />
          </button>
          <button className="icon-btn" title="Put a link to this page in the note" onClick={() => addToNote(noteId, `[${title}, p. ${current}](${pdfUrl({ name, page: current })})`)}>
            <Link size={15} />
          </button>
          <button className={"icon-btn" + (list ? " on" : "")} title="Annotations" onClick={() => setList(!list)}>
            <List size={15} />
          </button>
          <button className="icon-btn" title="Export a copy with the annotations" onClick={() => void exportAnnotated(name, title)}>
            <Download size={15} />
          </button>
        </span>
      </div>

      <div className="pdfv-body">
        {thumbs && (
          <div className="pdfv-thumbs">
            {picked.length > 0 && (
              <div className="pdfv-insert">
                <button
                  className="btn primary"
                  onClick={() => {
                    addToNote(noteId, `![${title}](${pdfUrl({ name, pages: picked })})`);
                    setPicked([]);
                  }}
                >
                  Insert {picked.length === 1 ? "page " + picked[0] : picked.length + " pages"}
                </button>
                <span className="muted">{formatPages(picked)}</span>
              </div>
            )}
            {shapes.map((s, i) => (
              <Thumb
                key={i}
                name={name}
                n={i + 1}
                shape={s}
                current={current === i + 1}
                checked={picked.includes(i + 1)}
                onOpen={() => goTo(i + 1)}
                onCheck={() => setPicked((p) => (p.includes(i + 1) ? p.filter((x) => x !== i + 1) : [...p, i + 1].sort((a, b) => a - b)))}
              />
            ))}
          </div>
        )}
        <div
          className="pdfv-pages"
          ref={scroller}
          onScroll={(e) => {
            const box = e.currentTarget;
            const line = box.scrollTop + box.clientHeight / 3;
            let page = 1;
            for (const el of box.querySelectorAll<HTMLElement>(".pdf-page")) {
              if (el.offsetTop <= box.scrollTop + 1) spot.current = { page: Number(el.dataset.page), into: (box.scrollTop - el.offsetTop) / el.offsetHeight };
              if (el.offsetTop > line) break;
              page = Number(el.dataset.page);
            }
            if (box.scrollTop <= 1) spot.current = null; // at the very top, stay there
            setCurrent(page);
          }}
          onMouseUp={() => {
            if (tool === "highlight" || tool === "underline") markSelection(tool);
          }}
          onClick={(e) => {
            if (!tool && window.getSelection()?.isCollapsed !== false) setSelected(markAt(e));
            if (!(e.target as HTMLElement).closest(".textLayer span")) root.current?.focus();
          }}
          onContextMenu={(e) => {
            const id = markAt(e);
            const mark = marks.find(([m]) => m === id)?.[1];
            if (!id || !mark) return;
            setSelected(id);
            showMenuAt(e, [
              { label: "Quote into Note", onClick: () => quote(mark) },
              { label: "Delete Annotation", danger: true, onClick: () => remove(id) },
            ]);
          }}
        >
          {error ? (
            <div className="pdf-page-error">{error}</div>
          ) : (
            fit > 0 &&
            shapes.map((s, i) => (
              <Page
                key={i}
                name={name}
                n={i + 1}
                width={width}
                shape={s}
                marks={marks}
                selected={selected}
                tool={tool}
                color={color}
                query={query.trim()}
                onViewport={onViewport}
                onDrag={onDrag}
              />
            ))
          )}
        </div>
        {list && (
          <div className="pdfv-list">
            {!marks.length && <div className="muted">No annotations yet.</div>}
            {marks.map(([id, m]) => (
              <div
                key={id}
                className={"pdfv-mark" + (id === selected ? " selected" : "")}
                onClick={() => {
                  setSelected(id);
                  const view = viewports.current.get(m.page);
                  const shape = view && shapesFor([[id, m]], m.page, view)[0];
                  goTo(m.page, shape ? Math.max(0, (shape.type === "rect" ? shape.y : shape.points[0][1]) - 120) : 0);
                }}
              >
                <i style={{ background: m.color }} />
                <span>
                  <small className="muted">
                    p. {m.page} · {m.kind}
                  </small>
                  {m.text && <span>{m.text}</span>}
                </span>
                <button
                  className="pdfv-mark-btn"
                  title="Quote into the note"
                  onClick={(e) => {
                    e.stopPropagation();
                    quote(m);
                  }}
                >
                  ❝
                </button>
                <button
                  className="pdfv-mark-btn"
                  title="Delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(id);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
