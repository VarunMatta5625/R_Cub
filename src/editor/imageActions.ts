// What you can do with an image in a note: resize, crop, move, and get the text out of it.

import type { EditorView } from "@codemirror/view";
import type { MenuItem } from "../components/ContextMenu";
import { api } from "../lib/api";
import { isCaptionLine, isPictureLine } from "../lib/captions";
import { imageRefAt, splitAlt, withWidth } from "../lib/ext";
import { useApp } from "../store";
import { noteIdOf } from "./noteId";

const notify = (m: string) => useApp.getState().notify(m);

/** Document range of the image reference a widget stands for. */
export function refOf(view: EditorView, wrap: HTMLElement) {
  const from = view.posAtDOM(wrap);
  const ref = imageRefAt(view.state.sliceDoc(from, from + 4000), 0);
  return ref ? { from, to: from + ref.to, alt: [from + ref.alt[0], from + ref.alt[1]] as const, url: [from + ref.url[0], from + ref.url[1]] as const } : null;
}

export function setImageWidth(view: EditorView, wrap: HTMLElement, width: number | null) {
  const r = refOf(view, wrap);
  if (!r) return;
  const alt = view.state.sliceDoc(r.alt[0], r.alt[1]);
  const next = withWidth(alt, width);
  if (next !== alt) view.dispatch({ changes: { from: r.alt[0], to: r.alt[1], insert: next }, userEvent: "input.image" });
}

/** Points the image at a cropped attachment. A set width shrinks with the crop, so the picture keeps its scale. */
function replaceUrl(view: EditorView, wrap: HTMLElement, name: string, scale: number) {
  const r = refOf(view, wrap);
  if (!r) return;
  const alt = view.state.sliceDoc(r.alt[0], r.alt[1]);
  const { width } = splitAlt(alt);
  view.dispatch({
    changes: [
      ...(width ? [{ from: r.alt[0], to: r.alt[1], insert: withWidth(alt, width * scale) }] : []),
      { from: r.url[0], to: r.url[1], insert: "att:" + name },
    ],
    userEvent: "input.image",
  });
}

async function textOf(name: string): Promise<string | null> {
  try {
    const text = (await api.imageText(name)).trim();
    if (!text) notify("No text found in this image");
    return text || null;
  } catch (e) {
    notify(String(e));
    return null;
  }
}

async function copyText(name: string) {
  const text = await textOf(name);
  if (text === null) return;
  await api.copyText(text);
  notify("Copied text from image");
}

async function insertTextBelow(view: EditorView, wrap: HTMLElement, name: string) {
  const text = await textOf(name);
  if (text === null) return;
  const r = refOf(view, wrap);
  if (!r) return;
  const at = view.state.doc.lineAt(r.to).to;
  view.dispatch({ changes: { from: at, insert: "\n\n" + text }, userEvent: "input.image", scrollIntoView: true });
}

/** The picture's line, and its caption line if it has one; null when the picture shares its line. */
function captionOf(view: EditorView, from: number) {
  const { doc } = view.state;
  const line = doc.lineAt(from);
  if (!isPictureLine(line.text)) return null;
  const next = line.number < doc.lines ? doc.line(line.number + 1) : null;
  return { line, caption: next && isCaptionLine(next.text) ? next : null };
}

function editCaption(view: EditorView, wrap: HTMLElement) {
  const r = refOf(view, wrap);
  const at = r && captionOf(view, r.from);
  if (!at) return;
  const changes = at.caption ? undefined : { from: at.line.to, insert: "\n^ " };
  view.dispatch({ changes, selection: { anchor: at.caption ? at.caption.to : at.line.to + 3 }, userEvent: "input.image", scrollIntoView: true });
  view.focus();
}

const SIZES: [string, number][] = [
  ["Small (240 px)", 240],
  ["Medium (400 px)", 400],
  ["Large (560 px)", 560],
];

export function imageMenu(view: EditorView, wrap: HTMLElement, name: string | null): MenuItem[] {
  const r = refOf(view, wrap);
  const current = r ? splitAlt(view.state.sliceDoc(r.alt[0], r.alt[1])).width : undefined;
  const local = name !== null;
  // An encrypted picture cannot be read for text.
  const readable = local && !name.endsWith(".enc");
  const at = r && captionOf(view, r.from);
  return [
    { label: at?.caption ? "Edit Caption" : "Add Caption", disabled: !at, onClick: () => editCaption(view, wrap) },
    { sep: true },
    { label: "Copy Text from Image", disabled: !readable, onClick: () => void copyText(name!) },
    { label: "Insert Text Below", disabled: !readable, onClick: () => void insertTextBelow(view, wrap, name!) },
    { sep: true },
    {
      label: "Crop…",
      disabled: !local,
      onClick: () => useApp.getState().set({ modal: { type: "crop", name: name!, noteId: view.state.facet(noteIdOf), onDone: (n, scale) => replaceUrl(view, wrap, n, scale) } }),
    },
    { sep: true },
    ...SIZES.map(([label, w]): MenuItem => ({ label, checked: current === w, onClick: () => setImageWidth(view, wrap, w) })),
    { label: "Fit to Width", checked: current === undefined, onClick: () => setImageWidth(view, wrap, null) },
  ];
}

// ---- Moving an image by dragging it -----------------------------------------------------------

interface Dragged {
  view: EditorView;
  from: number;
  to: number;
  md: string;
}
let dragged: Dragged | null = null;
export const IMAGE_DRAG_TYPE = "application/x-cub-image";

export function startImageDrag(e: DragEvent, view: EditorView, wrap: HTMLElement) {
  const r = refOf(view, wrap);
  if (!r || !e.dataTransfer) return e.preventDefault();
  // A caption travels with its picture.
  const to = captionOf(view, r.from)?.caption?.to ?? r.to;
  const md = view.state.sliceDoc(r.from, to);
  dragged = { view, from: r.from, to, md };
  e.dataTransfer.setData(IMAGE_DRAG_TYPE, md);
  e.dataTransfer.setData("text/plain", md);
  e.dataTransfer.effectAllowed = "move";
}
export const endImageDrag = () => {
  dragged = null;
};

/** Tells the browser a dragged image may be dropped here; without this the drop never happens. */
export function overImage(e: DragEvent): boolean {
  if (!dragged || !e.dataTransfer?.types.includes(IMAGE_DRAG_TYPE)) return false;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  return true;
}

/** Handles a drop of a dragged image: moves its markdown above or below the line it was dropped on. */
export function dropImage(e: DragEvent, view: EditorView): boolean {
  const d = dragged;
  if (!d || !e.dataTransfer?.types.includes(IMAGE_DRAG_TYPE)) return false;
  e.preventDefault();
  dragged = null;
  if (d.view.state.sliceDoc(d.from, d.to) !== d.md) return true; // the note changed under the drag
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
  const block = view.lineBlockAt(pos);
  const y = e.clientY - view.documentTop;
  const above = y < (block.top + block.bottom) / 2;
  // The picture gets a paragraph of its own: blank lines are added where the neighbours are text.
  const doc = view.state.doc;
  const at = doc.lineAt(block.from);
  const text = (n: number) => n >= 1 && n <= doc.lines && doc.line(n).text.trim() !== "";
  const insert = above
    ? { from: at.from, insert: (text(at.number - 1) ? "\n" : "") + d.md + "\n" + (text(at.number) ? "\n" : "") }
    : { from: at.to, insert: (text(at.number) ? "\n\n" : "\n") + d.md + (text(at.number + 1) ? "\n" : "") };

  // Take the reference out of its old place. When it had a line to itself that line goes too, and so does
  // one of the two blank lines around it.
  const sdoc = d.view.state.doc;
  const src = sdoc.lineAt(d.from);
  const last = sdoc.lineAt(d.to);
  const alone = src.from === d.from && last.to === d.to;
  const cut = { from: d.from, to: d.to };
  let cutFrom = d.from;
  if (alone) {
    cut.to = Math.min(sdoc.length, last.to + 1);
    const next = last.number < sdoc.lines ? sdoc.line(last.number + 1) : null;
    const prevBlank = src.number > 1 && sdoc.line(src.number - 1).text.trim() === "";
    if (next && next.text.trim() === "" && prevBlank) cut.to = Math.min(sdoc.length, next.to + 1);
    else if (!next && src.from > 0) cutFrom = (prevBlank ? sdoc.line(src.number - 1).from : src.from) - 1; // last line: take the newline before it, and the blank line
  }

  if (d.view === view) {
    if (insert.from >= cutFrom && insert.from <= cut.to) return true; // dropped where it already is
    view.dispatch({ changes: [{ from: cutFrom, to: cut.to }, insert], userEvent: "move.drop" });
  } else {
    view.dispatch({ changes: insert, userEvent: "input.drop" });
    d.view.dispatch({ changes: { from: cutFrom, to: cut.to }, userEvent: "delete.drag" });
  }
  return true;
}
