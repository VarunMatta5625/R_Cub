<p align="center">
  <img src="docs/icon.png" width="96" alt="Cub icon">
</p>

<h1 align="center">R_Cub</h1>

<p align="center">
  <b>Cub</b>: a fast, private, markdown notes app for the Mac, in the spirit of Bear.<br>
  The <b>R</b> stands for <i>Reverse made</i>: the app was built by working backwards from what a great Mac notes app feels like.
</p>

<p align="center">
  <img src="docs/screenshots/hero-dark.png" alt="Cub in dark mode: tag sidebar, note list and live-preview editor">
</p>

Cub is a personal, desktop-only (macOS) app. Notes are plain markdown stored in one local SQLite file. No account, no server, no telemetry. Built with Tauri 2, React, CodeMirror 6 and SQLite (FTS5), it ships as a 14 MB `.app`.

> **About the screenshots.** They are the real Cub interface rendered with sample notes. The window is shown without the native macOS title bar and sidebar vibrancy, which only exist in the packaged app.

## Highlights

- **Live-preview markdown.** Headings, bold, links, task lists and code render as you type. Syntax marks reappear only on the line your cursor is on.
- **LaTeX and diagrams.** `$$...$$` and `$...$` render as math. A fenced block between lines of `|||` renders as an equation or, for TikZ, pgfplots, tikz-cd, circuitikz and chemfig, as a drawing. Errors show in red with TeX's own message. See [LaTeX and marks](#latex-and-marks).
- **Highlights and extra formatting.** `<:text:><y>` highlights, `<;text;><r>` colours text, and there are underline, super and subscript, spoiler, keycap and small caps marks.
- **Tags that nest.** Write `#work/atlas` anywhere in a note and the sidebar builds the tree.
- **Wiki links and backlinks.** `[[Other note]]` links notes, with autocomplete and a backlinks list.
- **Split panes.** Read one note while writing another. Drag the divider to resize, double-click to even out.
- **iA Writer-style focus mode.** Dim everything except the current sentence or paragraph, with typewriter scrolling.
- **Seven themes**, light and dark, plus iA Writer fonts bundled.
- **Fast search.** SQLite FTS5 across all notes, including text recognised inside pasted images.
- **Locked notes.** Per-note password encryption, with optional Touch ID unlock.
- **Sync across Macs** through any folder you pick (iCloud Drive, Dropbox, Syncthing).

## Tour

### Editor, light and dark

The editor hides markdown syntax until you need it. The Info panel (⇧⌘I) shows word count, reading time, an outline, backlinks and edit history.

<p align="center">
  <img src="docs/screenshots/hero-light.png" alt="Light mode with the Info panel open: outline, backlinks and history">
</p>

### Focus mode

⇧⌘F hides everything but the page. The sentence you are writing stays bright, the rest fades. Switch between sentence and paragraph focus, turn typewriter scrolling on or off, and optionally colour nouns, verbs and adjectives.

<p align="center">
  <img src="docs/screenshots/focus.png" alt="Focus mode highlighting a single sentence">
</p>

### Split panes

⌘\\ opens a second pane next to the first. ⇧⌘\\ switches between side-by-side and stacked. ⌥⌘← and ⌥⌘→ move between panes.

<p align="center">
  <img src="docs/screenshots/split.png" alt="Two notes open side by side">
</p>

### Jump to any note

⌘J opens a quick switcher. Press Return to open a note, ⌘Return to open it in a split.

<p align="center">
  <img src="docs/screenshots/quick-open.png" alt="Quick open palette filtering notes as you type">
</p>

### Search

Type in the search field and every match is highlighted in the list. Operators narrow the results: `#tag`, `@todo`, `@title`, and `-exclude`.

<p align="center">
  <img src="docs/screenshots/search.png" alt="Search results with highlighted matches">
</p>

### Info, outline and history

Every note has an outline you can click to jump around, a backlinks list, and automatic version history.

<p align="center">
  <img src="docs/screenshots/inspector.png" alt="Inspector panel in dark mode">
</p>

### Locked notes

Lock any note with a password (Argon2id key derivation, AES-256-GCM encryption). Locked notes stay out of search and out of sync in plain text. Opt in to Touch ID and the password is kept in your login keychain, released only after the Touch ID or Mac password prompt.

<p align="center">
  <img src="docs/screenshots/locked.png" alt="A locked note asking for its password">
</p>

### Themes

Light, Paper, Graphite, Midnight, Solarized Dark, Nord and Ink (OLED). Pick one for each appearance, or let Cub follow the system.

<p align="center">
  <img src="docs/screenshots/themes.png" alt="Gallery of the seven themes" width="760">
</p>

### Settings, sync and data

<p align="center">
  <img src="docs/screenshots/settings.png" alt="Settings: appearance, editor and focus mode" width="49%">
  <img src="docs/screenshots/settings-data.png" alt="Settings: sync, data and shortcuts" width="49%">
</p>

## More features

- **Native macOS feel.** Native menu bar, native right-click menus, sidebar vibrancy, traffic lights in the title bar.
- **Daily note.** ⇧⌘D opens today's note (named `YYYY-MM-DD`, tagged `#daily`), creating it if needed.
- **Quick note from anywhere.** ⇧⌘Space brings Cub forward from any app.
- **Image OCR.** Text inside pasted images is recognised with Apple Vision on a background thread and becomes searchable.
- **Images you can work with.** Paste or drop a picture. Drag its corner to resize (saved as `![alt|300](...)`), drag the picture to move it, or right-click to crop it, copy the text recognised in it, or insert that text below.
- **Import and export.** Import markdown files. Export a note as Markdown, HTML or PDF, or everything as a folder of Markdown.
- **Automatic backups.** A rolling daily copy of the database (last 7) is kept in `backups/`.
- **Sync.** Settings → Sync keeps notes in step through a folder, one JSON file per note. Locked notes stay encrypted. An edit made on two Macs keeps both versions (the older becomes a "conflict copy").
- **Tables, code blocks, task lists, quotes**, with ⌥⌘T to align a markdown table.
- **Pin, archive, trash** and a Todo view across every note with open tasks.

## LaTeX and marks

### Math and figures

- Inline math is written `$E=mc^2$`; display math is `$$ ... $$`.
- A block starts with a line `|||` and ends with a line `|||`, the way a code fence uses backticks. Add a word after the opening fence (`|||tikz`, `|||tex`, `|||math`) to force how it is rendered; otherwise Cub picks from the content.
- Equations go through KaTeX, including `\ce{...}` chemistry. If KaTeX cannot handle an equation, a real TeX engine takes over, so `align`, `cases` and other AMS environments work.
- Graphics (`tikzpicture`, `axis`, `tikzcd`, `circuitikz`, `\chemfig`, 3D plots) and plain LaTeX text are typeset by a real TeX engine compiled to WebAssembly, then drawn as SVG that follows the theme's text colour. Packages and TikZ libraries are loaded for you from what the code uses. Only TeX Live files bundled in the app are available; nothing is downloaded or read from disk.
- Click a rendered block to edit it. The source appears with a live preview below, refreshed shortly after you stop typing. A failure replaces the figure with a red message, such as "Undefined control sequence", and the offending line.
- Type a backslash inside math to get command completion.
- ⇧⌘T opens the template picker: equations, plots, bar charts, 3D surfaces, flowcharts, trees, state machines, commutative diagrams, circuits and molecules, each with a live preview. Put the cursor in any `|||` block and choose Format → Math and Diagrams → Save Block as Template to keep your own; they are stored in the database, so backups include them.
- HTML export embeds math and figures. The first figure of a session takes a moment while the engine starts; later ones are cached.

### Highlights and marks

Wrap text in a mark, then an optional colour in angle brackets. The default colour is yellow for highlights and red for text colour.

| Syntax | Result |
| --- | --- |
| `<:text:><y>` | highlight |
| `<;text;><r>` | coloured text |
| `<+text+>` or `<+text+><b>` | underline, optionally coloured |
| `<^x^>`, `<,x,>` | superscript, subscript |
| `<?text?>` | spoiler, blurred until hovered |
| `<=K=>` | keycap |
| `<!text!>` | small caps |

Colours: `y` yellow, `o` orange, `r` red, `p` pink, `u` purple, `b` blue, `c` cyan, `g` green, `n` brown, `k` gray. Add `1` (light), `2` (normal) or `3` (dark), for example `<y3>`. ⇧⌘H highlights the selection, ⌘U underlines, and the Format menu has colours, lighter and darker shades, and templates for TikZ drawings, plots, commutative diagrams, circuits and chemical structures.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| New note / new note in split | ⌘N / ⇧⌘N |
| Jump to note | ⌘J |
| Search / find in note | ⌘F / ⌥⌘F |
| Split pane / close pane | ⌘\\ / ⌘W |
| Switch pane | ⌥⌘← / ⌥⌘→ |
| Split direction | ⇧⌘\\ |
| Focus mode | ⇧⌘F |
| Info panel | ⇧⌘I |
| Toggle sidebar / note list | ⌥⌘S / ⌥⌘L |
| Bold, italic, strike, code | ⌘B, ⌘I, ⇧⌘X, ⌘E |
| Headings, todo, link | ⌘1–6, ⌘T, ⌘K |
| Highlight, underline | ⇧⌘H, ⌘U |
| Inline math, LaTeX block | ⇧⌘M, ⌥⌘M |
| Insert LaTeX template | ⇧⌘T |
| Align table | ⌥⌘T |
| Follow link or tag | ⌘-click (⌥⌘-click opens in a split) |
| Daily note | ⇧⌘D |
| Quick note from anywhere | ⇧⌘Space |

## Build and run

Requirements: macOS 12+, [Rust](https://rustup.rs), Node.js and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm tauri dev      # development, with hot reload
pnpm tauri build    # produces src-tauri/target/release/bundle/macos/Cub.app
```

Copy `Cub.app` to `/Applications` to install it. The app is ad-hoc signed, so on first launch you may need to right-click it and choose Open.

### Tests

```sh
pnpm test                 # parser, sentence splitting, tags (vitest)
cd src-tauri && cargo test    # store, search, encryption
```

### Where your data lives

`~/Library/Application Support/app.local.cub/` holds `cub.db`, `attachments/` and `backups/`. Settings → Data has export and backup buttons.

## How it is built

| Layer | Tech |
| --- | --- |
| Shell | Tauri 2 (Rust), native menus, window vibrancy |
| UI | React 19, Zustand, Vite |
| Editor | CodeMirror 6 with custom live-preview and focus extensions |
| LaTeX | KaTeX for equations; TeX (TikZJax build, WebAssembly) in a Web Worker for figures; dvi2html to SVG |
| Storage | SQLite with FTS5 (rusqlite, bundled) |
| Crypto | Argon2id + AES-256-GCM per locked note |
| macOS APIs | Vision (OCR), LocalAuthentication (Touch ID), Keychain |

```
src/            React app: components, editor extensions, store, markdown parsing
src-tauri/src/  Rust: store, crypto, sync, OCR, biometrics, backups, native menu
docs/           README images
```

### Performance notes

The note list loads 80 rows at a time and more as you scroll. The Inspector, Settings and the Markdown/HTML renderer load on first use. The part-of-speech tagger loads only when syntax highlighting is on. Live word counts run only while the Inspector or focus mode is showing.

### Good to know

- The LaTeX engine adds about 6 MB of bundled files (TeX binary, format dump, TeX Live support files and math fonts). It loads only when a note has a block that needs it. The DVI to SVG converter, dvi2html, is GPL-3.0; the TeX engine port and TeX Live files carry their own licences (LPPL and others).
- The TeX engine has no non-Latin font sets; accents and common symbols are transliterated, and anything else fails with a red error.

- Closing the window hides it and the app keeps running. Click the Dock icon or press ⇧⌘Space to bring it back. Quit with ⌘Q so pending edits are flushed. Quitting from the Dock menu skips that flush, so the last ~0.25 s of typing can be lost.
- Sync works between Macs running Cub. There is no iPhone or iPad app.
- Backups cover the database, not attachments.
- The iA Writer fonts in `public/fonts` are licensed under the SIL Open Font License 1.1.
