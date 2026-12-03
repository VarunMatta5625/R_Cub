import { invoke } from "@tauri-apps/api/core";
import { Fingerprint, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { typingElsewhere } from "../lib/focus";

export function LockScreen({ noteId, title, quiet, onUnlock }: { noteId: string; title: string; quiet?: boolean; onUnlock: (pw: string) => Promise<void> }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<boolean | null>(null); // password already remembered for Touch ID; null until known
  const field = useRef<HTMLInputElement>(null);
  const [canRemember, setCanRemember] = useState(false);
  const [remember, setRemember] = useState(false);

  const touch = async () => {
    setError("");
    try {
      await onUnlock(await invoke<string>("bio_unlock", { id: noteId }));
    } catch (err) {
      setError(String(err));
    }
  };

  useEffect(() => {
    let live = true;
    void (async () => {
      const has = await invoke<boolean>("bio_has", { id: noteId }).catch(() => false);
      if (!live) return;
      setSaved(!!has);
      if (!has) setCanRemember(!!(await invoke<boolean>("bio_available").catch(() => false)));
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  // Reached by typing a search, it takes neither the keyboard nor a Touch ID prompt until opened on purpose.
  useEffect(() => {
    if (saved === null || (quiet && typingElsewhere())) return;
    if (saved) void touch();
    else field.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, quiet]);

  return (
    <form
      className="lockscreen"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          if (remember) await invoke("bio_remember", { id: noteId, password: pw }).catch(() => {}); // also checks the password
          await onUnlock(pw);
        } catch (err) {
          setError(String(err));
          setBusy(false);
        }
      }}
    >
      <Lock size={30} strokeWidth={1.5} />
      <h2>{title}</h2>
      <p>This note is locked.</p>
      {saved && (
        <button type="button" className="btn" onClick={() => void touch()}>
          <Fingerprint size={15} /> Unlock with Touch ID
        </button>
      )}
      <input ref={field} type="password" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />
      {canRemember && (
        <label className="lock-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Unlock this note with Touch ID next time
        </label>
      )}
      {error && <div className="form-error">{error}</div>}
      <button className="btn primary" disabled={!pw || busy}>
        Unlock
      </button>
    </form>
  );
}
