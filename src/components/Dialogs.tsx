import { useState } from "react";
import { flushNote } from "../editor/registry";
import { api } from "../lib/api";
import { useApp, closePdfs } from "../store";
import { Overlay } from "./Overlay";

const close = () => useApp.getState().set({ modal: null });

export function PromptDialog({ title, label, initial, confirm, onSubmit }: { title: string; label: string; initial: string; confirm: string; onSubmit: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <Overlay onClose={close}>
      <form
        className="dialog small"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (v.trim()) (close(), onSubmit(v));
        }}
      >
        <h3>{title}</h3>
        <label>{label}</label>
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Escape" && close()} />
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={!v.trim()}>
            {confirm}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

export function SetLockDialog({ noteId }: { noteId: string }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [err, setErr] = useState("");
  const ok = a.length >= 4 && a === b;
  return (
    <Overlay onClose={close}>
      <form
        className="dialog small"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          try {
            const app = useApp.getState();
            await flushNote(noteId);
            closePdfs(noteId);
            await api.lock(noteId, a);
            app.bumpReload(noteId);
            close();
            await app.refresh();
          } catch (x) {
            setErr(String(x));
          }
        }}
      >
        <h3>Lock note</h3>
        <p className="muted">
          The note body is encrypted with this password (Argon2id + AES-256-GCM). There is no recovery: if you forget it, the text is gone. The title stays visible in lists.
        </p>
        <input autoFocus type="password" placeholder="Password (4+ characters)" value={a} onChange={(e) => setA(e.target.value)} onKeyDown={(e) => e.key === "Escape" && close()} />
        <input type="password" placeholder="Repeat password" value={b} onChange={(e) => setB(e.target.value)} />
        {err && <div className="form-error">{err}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ok}>
            Lock
          </button>
        </div>
      </form>
    </Overlay>
  );
}
