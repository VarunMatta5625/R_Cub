import { useEffect, useMemo, useState } from "react";
import { flushNote, jumpTo, publishLive, useLiveText } from "../editor/registry";
import { api, type Summary, type Version } from "../lib/api";
import { fullDate } from "../lib/format";
import { analyze, countWords } from "../lib/parse";
import { useApp } from "../store";

function outline(text: string) {
  const out: { level: number; text: string; line: number }[] = [];
  let fence = false;
  text.split("\n").forEach((l, i) => {
    if (/^\s{0,3}(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, text: m[2], line: i + 1 });
  });
  return out;
}

export function Inspector() {
  const noteId = useApp((s) => s.panes.find((p) => p.id === s.activePane)?.noteId ?? null);
  const notes = useApp((s) => s.notes);
  const live = useLiveText((s) => (noteId ? s.text[noteId] : undefined));
  const [summary, setSummary] = useState<Summary | null>(null);
  const [back, setBack] = useState<Summary[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [preview, setPreview] = useState<{ id: number; body: string } | null>(null);

  useEffect(() => {
    if (noteId) publishLive(noteId);
  }, [noteId]);

  useEffect(() => {
    setPreview(null);
    if (!noteId) {
      setSummary(null);
      return;
    }
    let stale = false;
    (async () => {
      const sm = await api.summary(noteId);
      if (stale) return;
      setSummary(sm);
      const [b, v] = await Promise.all([api.backlinks(noteId, sm.title), api.versions(noteId)]);
      if (!stale) {
        setBack(b);
        setVersions(v);
      }
    })().catch(() => {});
    return () => {
      stale = true;
    };
  }, [noteId, notes]);

  const text = live ?? "";
  const words = useMemo(() => countWords(text), [text]);
  const heads = useMemo(() => outline(text), [text]);
  if (!noteId || !summary) return <aside className="inspector" />;

  const restore = async () => {
    if (!preview) return;
    await flushNote(noteId);
    await api.save(noteId, preview.body, analyze(preview.body));
    useApp.getState().bumpReload(noteId);
    await useApp.getState().refresh();
    useApp.getState().notify("Version restored");
  };

  return (
    <aside className="inspector">
      <div className="drag-strip" data-tauri-drag-region />
      <section>
        <h4>Info</h4>
        <dl>
          <dt>Words</dt>
          <dd>{words}</dd>
          <dt>Characters</dt>
          <dd>{text.length}</dd>
          <dt>Reading time</dt>
          <dd>{Math.max(1, Math.round(words / 220))} min</dd>
          <dt>Created</dt>
          <dd>{fullDate(summary.createdAt)}</dd>
          <dt>Modified</dt>
          <dd>{fullDate(summary.updatedAt)}</dd>
        </dl>
      </section>
      <section>
        <h4>Outline</h4>
        {heads.length === 0 && <div className="muted">No headings</div>}
        {heads.map((h) => (
          <div key={h.line} className="outline-item" style={{ paddingLeft: (h.level - 1) * 12 }} onClick={() => jumpTo(noteId, h.line)}>
            {h.text}
          </div>
        ))}
      </section>
      <section>
        <h4>Backlinks</h4>
        {back.length === 0 && <div className="muted">No notes link here</div>}
        {back.map((b) => (
          <div key={b.id} className="outline-item" onClick={(e) => useApp.getState().openNote(b.id, { split: e.metaKey })}>
            {b.title}
          </div>
        ))}
      </section>
      <section>
        <h4>History</h4>
        {summary.locked && <div className="muted">Locked notes keep no history</div>}
        {!summary.locked && versions.length === 0 && <div className="muted">Earlier versions appear as you edit</div>}
        {versions.map((v) => (
          <div
            key={v.id}
            className={"outline-item" + (preview?.id === v.id ? " sel" : "")}
            onClick={async () => setPreview({ id: v.id, body: await api.versionBody(v.id) })}
          >
            {fullDate(v.createdAt)} <span className="muted">· {v.size} chars</span>
          </div>
        ))}
        {preview && (
          <div className="version-preview">
            <pre>{preview.body.slice(0, 1200)}</pre>
            <button className="btn primary" onClick={() => void restore()}>
              Restore this version
            </button>
          </div>
        )}
      </section>
    </aside>
  );
}
