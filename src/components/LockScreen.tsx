import { invoke } from "@tauri-apps/api/core";
import { Fingerprint, Lock } from "lucide-react";
import { useEffect, useState } from "react";

export function LockScreen({ noteId, title, onUnlock }: { noteId: string; title: string; onUnlock: (pw: string) => Promise<void> }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false); // password already remembered for Touch ID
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
      if (has) void touch();
      else setCanRemember(!!(await invoke<boolean>("bio_available").catch(() => false)));
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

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
      <input type="password" autoFocus={!saved} placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />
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
