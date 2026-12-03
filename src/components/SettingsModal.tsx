import { homeDir, join } from "@tauri-apps/api/path";
import { useEffect, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { importMarkdown } from "../lib/importNotes";
import { api } from "../lib/api";
import { setSyncFolder, syncNow, useSync } from "../lib/sync";
import { confirmEmptyTrash } from "../lib/trash";
import { FONTS, THEMES, useSettings, type FontId, type FocusScope } from "../lib/settings";
import { useApp } from "../store";
import { Overlay } from "./Overlay";

const close = () => useApp.getState().set({ modal: null });

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <label>{label}</label>
      <div>{children}</div>
    </div>
  );
}

/** Search by meaning: kept with the notes, not with the look of this window. */
function MeaningSetting() {
  const [status, setStatus] = useState<[boolean, number]>();
  const ask = () => void api.meaningStatus().then(setStatus);
  useEffect(() => {
    ask();
    const timer = setInterval(ask, 2000);
    return () => clearInterval(timer);
  }, []);
  const [on, pending] = status ?? [false, 0];
  return (
    <>
      <h4>Search</h4>
      <Row label="Search by meaning">
        <input type="checkbox" checked={on} disabled={!status} onChange={(e) => void api.meaningSetEnabled(e.target.checked).then(ask)} />
      </Row>
      <div className="muted set-note">
        {pending > 0 ? `Reading ${pending} note${pending === 1 ? "" : "s"}…` : "Also lists notes that say what you searched for in other words. Works on this Mac only; locked notes are never read."}
      </div>
    </>
  );
}

export function SettingsModal() {
  const s = useSettings();
  const app = useApp.getState();
  const darkThemes = THEMES.filter((t) => t.dark);
  const lightThemes = THEMES.filter((t) => !t.dark);
  const guard = (fn: () => Promise<void>) => () => void fn().catch((e) => app.notify(String(e)));
  const sync = useSync();

  return (
    <Overlay onClose={close}>
      <div className="dialog settings" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && close()} tabIndex={-1}>
        <div className="dialog-head">
          <h3>Settings</h3>
          <button className="btn" onClick={close}>
            Done
          </button>
        </div>

        <h4>Appearance</h4>
        <Row label="Mode">
          <select value={s.appearance} onChange={(e) => s.set({ appearance: e.target.value as typeof s.appearance })}>
            <option value="auto">Match system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </Row>
        <Row label="Dark theme">
          <select value={s.darkTheme} onChange={(e) => s.set({ darkTheme: e.target.value as typeof s.darkTheme })}>
            {darkThemes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Light theme">
          <select value={s.lightTheme} onChange={(e) => s.set({ lightTheme: e.target.value as typeof s.lightTheme })}>
            {lightThemes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Row>

        <h4>Editor</h4>
        <Row label="Font">
          <select value={s.font} onChange={(e) => s.set({ font: e.target.value as FontId })}>
            {Object.entries(FONTS).map(([id, f]) => (
              <option key={id} value={id}>
                {f.name}
              </option>
            ))}
          </select>
        </Row>
        <Row label={`Size · ${s.fontSize}px`}>
          <input type="range" min={13} max={24} value={s.fontSize} onChange={(e) => s.set({ fontSize: +e.target.value })} />
        </Row>
        <Row label={`Line height · ${s.lineHeight.toFixed(2)}`}>
          <input type="range" min={1.3} max={2} step={0.05} value={s.lineHeight} onChange={(e) => s.set({ lineHeight: +e.target.value })} />
        </Row>
        <Row label="Text width">
          <select value={s.width} onChange={(e) => s.set({ width: e.target.value as typeof s.width })}>
            <option value="narrow">Narrow</option>
            <option value="medium">Medium</option>
            <option value="wide">Wide</option>
            <option value="full">Full</option>
          </select>
        </Row>
        <Row label="Hide markdown syntax">
          <input type="checkbox" checked={s.hideSyntax} onChange={(e) => s.set({ hideSyntax: e.target.checked })} />
        </Row>
        <Row label="Spell check">
          <input type="checkbox" checked={s.spellcheck} onChange={(e) => s.set({ spellcheck: e.target.checked })} />
        </Row>

        <h4>Focus mode (⇧⌘F)</h4>
        <Row label="Highlight">
          <select value={s.focusScope} onChange={(e) => s.set({ focusScope: e.target.value as FocusScope })}>
            <option value="sentence">Current sentence</option>
            <option value="paragraph">Current paragraph</option>
            <option value="off">Nothing (no dimming)</option>
          </select>
        </Row>
        <Row label="Typewriter scrolling">
          <input type="checkbox" checked={s.typewriter} onChange={(e) => s.set({ typewriter: e.target.checked })} />
        </Row>
        <Row label="Syntax highlight (nouns, verbs…)">
          <input type="checkbox" checked={s.syntaxHighlight} onChange={(e) => s.set({ syntaxHighlight: e.target.checked })} />
        </Row>
        <Row label="Focus font">
          <select value={s.focusFont} onChange={(e) => s.set({ focusFont: e.target.value as typeof s.focusFont })}>
            <option value="same">Same as editor</option>
            {Object.entries(FONTS).map(([id, f]) => (
              <option key={id} value={id}>
                {f.name}
              </option>
            ))}
          </select>
        </Row>

        <h4>Calculator</h4>
        <Row label="Significant figures">
          <input type="number" min={1} max={15} value={s.calcDigits} onChange={(e) => s.set({ calcDigits: Math.min(15, Math.max(1, Math.floor(+e.target.value) || 4)) })} />
        </Row>
        <Row label="Always use scientific notation">
          <input type="checkbox" checked={s.calcScientific} onChange={(e) => s.set({ calcScientific: e.target.checked })} />
        </Row>

        <MeaningSetting />

        <h4>Flashcards</h4>
        <Row label="New cards per day">
          <input type="number" min={0} max={500} value={s.newCardsPerDay} onChange={(e) => s.set({ newCardsPerDay: Math.min(500, Math.max(0, Math.floor(+e.target.value) || 0)) })} />
        </Row>
        <Row label="Reviews per day">
          <input type="number" min={0} max={5000} value={s.reviewsPerDay} onChange={(e) => s.set({ reviewsPerDay: Math.min(5000, Math.max(0, Math.floor(+e.target.value) || 0)) })} />
        </Row>
        <div className="muted set-note">Cards come from notes tagged #flashcards: lines like "Question :: Answer", and spoilers.</div>

        <h4>Sync</h4>
        <Row label="Folder">
          <span className="muted">{sync.folder ?? "Off"}</span>
        </Row>
        <div className="set-buttons">
          <button
            className="btn"
            onClick={guard(async () => {
              const start = await join(await homeDir(), "Library", "Mobile Documents", "com~apple~CloudDocs").catch(() => undefined);
              const dir = await open({ directory: true, title: "Choose a sync folder (iCloud Drive, Dropbox, …)", defaultPath: start });
              if (typeof dir === "string") await setSyncFolder(dir);
            })}
          >
            {sync.folder ? "Change folder…" : "Choose folder…"}
          </button>
          {sync.folder && (
            <>
              <button className="btn" disabled={sync.busy} onClick={guard(syncNow)}>
                {sync.busy ? "Syncing…" : "Sync now"}
              </button>
              <button className="btn" onClick={guard(() => setSyncFolder(null))}>
                Turn off
              </button>
            </>
          )}
        </div>
        <div className="muted set-note">
          {sync.error
            ? `Sync failed: ${sync.error}`
            : sync.folder
              ? sync.last
                ? `Last synced ${new Date(sync.last).toLocaleTimeString()}. Syncs between Macs running Cub; locked notes stay encrypted.`
                : "Syncs between Macs running Cub; locked notes stay encrypted."
              : "Keeps notes in step across your Macs through a folder you choose (iCloud Drive, Dropbox, Syncthing…). It never touches the database file."}
        </div>

        <h4>Data</h4>
        <div className="set-buttons">
          <button
            className="btn"
            onClick={guard(importMarkdown)}
          >
            Import Markdown files…
          </button>
          <button
            className="btn"
            onClick={guard(async () => {
              const dir = await open({ directory: true, title: "Export all notes to folder" });
              if (typeof dir !== "string") return;
              const n = await api.exportAll(dir);
              app.notify(`Exported ${n} notes (locked notes are skipped)`);
            })}
          >
            Export all as Markdown…
          </button>
          <button
            className="btn"
            onClick={guard(async () => {
              const path = await save({ defaultPath: "cub-backup.db" });
              if (!path) return;
              await api.backup(path);
              app.notify("Backed up the database, with attached files in a folder beside it");
            })}
          >
            Back up database…
          </button>
          <button className="btn" onClick={guard(confirmEmptyTrash)}>
            Empty Trash…
          </button>
        </div>

        <h4>Shortcuts</h4>
        <div className="shortcuts">
          {[
            ["New note", "⌘N"],
            ["New note in split", "⇧⌘N"],
            ["New note from template", "⌃⌘N"],
            ["Jump to note", "⌘J"],
            ["Search", "⌘F"],
            ["Review flashcards", "⌥⌘R"],
            ["Find in note", "⌥⌘F"],
            ["Split pane / close pane", "⌘\\  /  ⌘W"],
            ["Switch pane", "⌥⌘← / ⌥⌘→"],
            ["Split direction", "⇧⌘\\"],
            ["Focus mode", "⇧⌘F"],
            ["Info panel", "⇧⌘I"],
            ["Sidebar / note list", "⌥⌘S / ⌥⌘L"],
            ["Bold / italic / strike / code", "⌘B ⌘I ⇧⌘X ⌘E"],
            ["Headings / todo / link", "⌘1–6 · ⌘T · ⌘K"],
            ["Highlight / underline", "⇧⌘H · ⌘U"],
            ["Inline math / LaTeX block", "⇧⌘M · ⌥⌘M"],
            ["Align table", "⌥⌘T"],
            ["Follow link or tag", "⌘-click  (⌥⌘-click in split)"],
            ["Quick note from anywhere", "⇧⌘Space"],
          ].map(([a, b]) => (
            <div key={a}>
              <span>{a}</span>
              <kbd>{b}</kbd>
            </div>
          ))}
        </div>
        <h4>LaTeX and marks</h4>
        <div className="shortcuts">
          {[
            ["Math", "$x^2$   $$x^2$$"],
            ["LaTeX block", "|||  …  |||"],
            ["Diagram or plot", "|||tikz  …  |||"],
            ["Insert template", "⇧⌘T"],
            ["Image: resize, move", "drag corner, drag picture"],
            ["Image: crop, copy text", "right-click"],
            ["Highlight", "<:text:><y>"],
            ["Text colour", "<;text;><r>"],
            ["Underline, super, sub", "<+u+>  <^2^>  <,2,>"],
            ["Spoiler, keycap, small caps", "<?s?>  <=K=>  <!c!>"],
            ["Colours (shade 1–3)", "y o r p u b c g n k  ·  <y1> <y3>"],
          ].map(([a, b]) => (
            <div key={a}>
              <span>{a}</span>
              <kbd>{b}</kbd>
            </div>
          ))}
        </div>
      </div>
    </Overlay>
  );
}
