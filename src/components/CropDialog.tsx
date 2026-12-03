import { useEffect, useRef, useState } from "react";
import { api, attachmentUrl } from "../lib/api";
import { useApp } from "../store";
import { Overlay } from "./Overlay";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Drag = { kind: "new" | "move" | "nw" | "ne" | "sw" | "se"; x0: number; y0: number; box: Box };

const MIN = 12;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Cuts a picture down to the part you drag over. The result is saved as a new attachment; the original stays until the note is locked. */
export function CropDialog({ name, noteId, onDone }: { name: string; noteId: string; onDone: (newName: string, scale: number) => void }) {
  const img = useRef<HTMLImageElement>(null);
  const drag = useRef<Drag | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => useApp.getState().set({ modal: null });

  const point = (e: React.PointerEvent) => {
    const r = img.current!.getBoundingClientRect();
    return { x: clamp(e.clientX - r.left, 0, r.width), y: clamp(e.clientY - r.top, 0, r.height), W: r.width, H: r.height };
  };

  const begin = (kind: Drag["kind"]) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = point(e);
    drag.current = { kind, x0: p.x, y0: p.y, box: box ?? { x: p.x, y: p.y, w: 0, h: 0 } };
  };

  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    const b = d.box;
    if (d.kind === "new") setBox({ x: Math.min(d.x0, p.x), y: Math.min(d.y0, p.y), w: Math.abs(p.x - d.x0), h: Math.abs(p.y - d.y0) });
    else if (d.kind === "move") setBox({ ...b, x: clamp(b.x + p.x - d.x0, 0, p.W - b.w), y: clamp(b.y + p.y - d.y0, 0, p.H - b.h) });
    else {
      // A corner moves while the opposite corner stays put.
      const fixedX = d.kind.endsWith("w") ? b.x + b.w : b.x;
      const fixedY = d.kind.startsWith("n") ? b.y + b.h : b.y;
      setBox({ x: Math.min(fixedX, p.x), y: Math.min(fixedY, p.y), w: Math.abs(p.x - fixedX), h: Math.abs(p.y - fixedY) });
    }
  };
  const end = () => {
    drag.current = null;
    setBox((b) => (b && (b.w < MIN || b.h < MIN) ? null : b));
  };

  const apply = async () => {
    const el = img.current;
    if (!el || !box || box.w < MIN || box.h < MIN || busy) return;
    setBusy(true);
    try {
      const shown = el.getBoundingClientRect().width;
      const k = el.naturalWidth / shown;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(box.w * k);
      canvas.height = Math.round(box.h * k);
      canvas.getContext("2d")!.drawImage(el, box.x * k, box.y * k, box.w * k, box.h * k, 0, 0, canvas.width, canvas.height);
      const b64 = canvas.toDataURL("image/png").split(",")[1];
      const saved = await api.saveAttachment(b64, "png", noteId);
      close();
      onDone(saved, box.w / shown);
    } catch (e) {
      setBusy(false);
      useApp.getState().notify("Could not crop: " + e);
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "Enter") void apply();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <Overlay className="crop-overlay" onClose={close}>
      <div className="dialog crop" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Crop image</h3>
        <div className="crop-stage" onPointerDown={begin("new")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
          {/* att:// is another origin than the page; without CORS mode the canvas would be tainted and could not be saved. */}
          <img ref={img} src={attachmentUrl(name)} crossOrigin="anonymous" draggable={false} alt="" />
          {box && (
            <div className="crop-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} onPointerDown={begin("move")}>
              {(["nw", "ne", "sw", "se"] as const).map((c) => (
                <span key={c} className={"crop-handle " + c} onPointerDown={begin(c)} />
              ))}
            </div>
          )}
        </div>
        <div className="dialog-actions">
          <span className="muted crop-hint">{box ? Math.round(box.w) + " × " + Math.round(box.h) + " px shown" : "Drag over the part to keep"}</span>
          <button className="btn" onClick={() => setBox(null)} disabled={!box}>
            Reset
          </button>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void apply()} disabled={!box || busy}>
            Crop
          </button>
        </div>
      </div>
    </Overlay>
  );
}
