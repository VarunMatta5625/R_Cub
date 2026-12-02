<p align="center">
  <img src="docs/icon.png" width="96" alt="Cub icon">
</p>

<h1 align="center">R_Cub</h1>

<p align="center">
  <b>Cub</b>: a fast, private markdown notes app for the Mac, in the spirit of Bear, with real LaTeX built in.<br>
  The <b>R</b> stands for <i>Reverse made</i>: the app was built by working backwards from what a great Mac notes app feels like.
</p>

<p align="center">
  <img src="docs/screenshots/hero-dark.png" alt="Cub in dark mode: tag sidebar, note list and live-preview editor">
</p>

Cub is a personal, desktop-only (macOS 12+) app. Notes are plain markdown stored in one local SQLite file. No account, no server, no telemetry, and LaTeX renders offline. Built with Tauri 2, React, CodeMirror 6 and SQLite (FTS5), it ships as a 14 MB `.app`.

> **About the screenshots.** They are the real Cub interface rendered in a browser with sample notes, so the native macOS title bar, sidebar vibrancy and right-click menus that the packaged app has are not shown.

## Contents

- [What you can use it for](#what-you-can-use-it-for)
- [Writing](#writing)
- [Math, diagrams and LaTeX](#math-diagrams-and-latex)
- [Highlights and text marks](#highlights-and-text-marks)
- [Pictures](#pictures)
- [Organising notes](#organising-notes)
- [Finding things](#finding-things)
- [Windows, panes and focus](#windows-panes-and-focus)
- [Privacy and locked notes](#privacy-and-locked-notes)
- [History, trash and backups](#history-trash-and-backups)
- [Sync, import and export](#sync-import-and-export)
- [Appearance and settings](#appearance-and-settings)
- [Mac integration](#mac-integration)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Build and run](#build-and-run)
- [How it is built](#how-it-is-built)
- [Limits and good to know](#limits-and-good-to-know)

## What you can use it for

| Use it as | What does the work |
| --- | --- |
| **Lecture and study notes** | Inline and display math, equation templates, highlights, spoilers for self-testing, outline |
| **Physics and engineering notebook** | Function and data plots, 3D surfaces, circuit diagrams, geometry figures |
| **Chemistry notebook** | `\ce{...}` reactions and drawn structures with chemfig |
| **Maths homework and handouts** | Theorem and proof blocks, commutative diagrams, then Print / Save as PDF or HTML export |
| **Computer science notes** | Syntax-highlighted code blocks, flowcharts, trees, state machines, neural network sketches |
| **Personal wiki or Zettelkasten** | `[[wiki links]]`, backlinks, nested tags, quick switcher |
| **Journal** | One keystroke for today's note, with passwords and Touch ID for private entries |
| **To-do and project tracker** | Task lists, the Todo view across every note, pinning and archive |
| **Meeting notes** | Quick note from any app, split panes to read the agenda while writing minutes |
| **Writing desk** | Focus mode, typewriter scrolling, part-of-speech colouring, session word count |
| **Screenshot and receipt box** | Paste pictures, then search for the words inside them |
| **Snippet library** | Fenced code in many languages, instant search, Copy Markdown |

## Writing

### Live-preview markdown

Cub hides markdown syntax and shows the result as you type. The marks reappear on the line your cursor is on, so the file stays plain markdown. The hiding can be turned off in Settings.

<p align="center">
  <img src="docs/screenshots/hero-light.png" alt="Light mode with the Info panel open: outline, backlinks and history">
</p>

| Element | Details |
| --- | --- |
| Headings | Levels 1 to 6, and underlined (setext) headings |
| Text styles | Bold, italic, strikethrough, inline code |
| Lists | Bulleted, numbered and task lists; Return continues the list |
| Checkboxes | Click to tick or untick; finished tasks are dimmed |
| Quotes | Return on an empty quote line leaves the quote |
| Code blocks | Fenced blocks with syntax highlighting for many languages |
| Tables | Insert Table, and ⌥⌘T to line up the columns (alignment markers are kept) |
| Rules, links, URLs | Horizontal rules, markdown links and bare URLs; ⌘-click opens a web link in your browser |

### Editing helpers

- **Autocomplete** for tags after `#`, note titles after `[[`, and LaTeX commands after `\` inside math.
- **Find in note** (⌥⌘F), with replace and multiple selections.
- **Autosave** a quarter of a second after you stop typing, and again when focus leaves the editor.
- **Spell check** and autocorrect, switchable in Settings.
- **Blank notes tidy themselves up**: an empty note is discarded when you leave it.
- **Undo and redo**, Tab to indent.

## Math, diagrams and LaTeX

<p align="center">
  <img src="docs/screenshots/latex.png" alt="A physics note with inline math, aligned equations, a damped wave plot and a circuit diagram">
</p>

Everything below is bundled in the app. Nothing is downloaded and no TeX installation is needed.

### Three ways to write it

| Form | Example | Result |
| --- | --- | --- |
| Inline math | `$E = mc^2$` | Math inside a sentence |
| Display math | `$$ ... $$` on one line or several | A centred equation |
| LaTeX block | A line with three pipes, the content, then another line with three pipes | An equation, drawing or typeset text |

```text
|||tikz
\begin{tikzpicture}
  \draw[->] (0,0) -- (3,0) node[right] {$x$};
  \draw[thick,blue] (0,0) .. controls (1,2) and (2,2) .. (3,0.5);
\end{tikzpicture}
|||
```

Money stays text: `$5 and $10` is not treated as math. Write `\$` for a literal dollar sign. Math and marks inside code are left alone.

### What can be rendered

- **Equations** with KaTeX, including `\ce{...}` chemistry. When KaTeX cannot handle something, a real TeX engine takes over, so `align`, `cases`, matrices and other AMS environments work.
- **TikZ drawings**, **pgfplots** charts (functions, bar charts, scattered data, 3D surfaces), **tikz-cd** commutative diagrams, **circuitikz** circuits, **chemfig** molecules and **tikz-3dplot** figures.
- **LaTeX text**: sections, lists, tables, theorem and proof blocks.
- **Whole documents**: paste something with `\documentclass` and `\begin{document}` and Cub copes.

### It works things out for you

- The engine is chosen from the content. A word after the opening fence forces it: `tikz`, `tex`, `latex`, `pgf`, `pgfplots`, `plot`, `diagram`, `circuit`, `circuitikz`, `chem`, `document` for the TeX engine, and `math`, `equation`, `eq`, `katex` for equations.
- Packages and TikZ libraries are loaded from what the code uses, so you rarely need a preamble. Your own `\usepackage` lines work for packages that are bundled.
- Figures are crisp SVG and follow the theme's text colour.
- Click a rendered block to edit it. The source appears with a **live preview** underneath.
- Mistakes show as a **red error box** with TeX's own message and the offending line, not a silent blank.
- A runaway job is stopped after 15 seconds (60 for the first one, which also starts the engine). Results are cached while the app runs.
- Type `\` in math for **command completion**; Tab walks through the braces.

### Template picker

⇧⌘T opens a searchable list with a live preview of each template. Return inserts it with the body selected, ready to edit.

<p align="center">
  <img src="docs/screenshots/templates.png" alt="Template picker filtered to Flowchart, showing a live preview">
</p>

| Group | Built-in templates |
| --- | --- |
| Equations (7) | Quadratic formula, aligned equations, piecewise function, matrix, Taylor series, Maxwell's equations, chemical reaction |
| Plots (5) | Function plot, two curves with legend, bar chart, data points with fit, 3D surface |
| Geometry (4) | Axes with vectors, unit circle, triangle with angles, Venn diagram |
| Diagrams (6) | Flowchart, binary tree, neural network, state machine, commutative square, short exact sequence |
| Circuits (3) | RC circuit, voltage divider, inverting op-amp amplifier |
| Chemistry (3) | Benzene, ethanol, acetic acid |
| Text (2) | Theorem and proof, table |

**Your own templates:** put the cursor inside any block and choose Format → Math and Diagrams → **Save Block as Template…**. They appear first in the picker under "Mine"; ⌘⌫ deletes one. They are stored in the database, so backups include them.

The Format menu also has Inline Math, LaTeX Block (wraps the selection), and one-click starters for a TikZ drawing, plot, commutative diagram, circuit and chemical structure.

## Highlights and text marks

<p align="center">
  <img src="docs/screenshots/marks.png" alt="Highlights, coloured text, underline, superscript, keycaps, small caps, a spoiler and a chemical structure">
</p>

Wrap text in a mark, optionally followed by a colour in angle brackets. Marks can be nested.

| Syntax | Result |
| --- | --- |
| `<:text:><y>` | Highlight (yellow if no colour is given) |
| `<;text;><r>` | Coloured text (red if no colour is given) |
| `<+text+>` or `<+text+><b>` | Underline, optionally coloured |
| `<^x^>` | Superscript |
| `<,x,>` | Subscript |
| `<?text?>` | Spoiler, blurred until hovered |
| `<=K=>` | Keycap |
| `<!text!>` | Small caps |

**Ten colours:** `y` yellow, `o` orange, `r` red, `p` pink, `u` purple, `b` blue, `c` cyan, `g` green, `n` brown, `k` gray. Add `1` (light), `2` (normal) or `3` (dark), for example `<y3>`.

You do not need to type them: ⇧⌘H highlights, ⌘U underlines, and the Format menu has Highlight and Text Color submenus, Lighter Shade, Darker Shade and the other marks. Using the same command again removes the mark.

## Pictures

Paste or drag an image into a note. It is copied into Cub's own attachments folder.

<p align="center">
  <img src="docs/screenshots/images.png" alt="Cropping a pasted whiteboard picture">
</p>

| Do this | How |
| --- | --- |
| Resize | Drag the corner handle, or right-click: Small (240 px), Medium (400 px), Large (560 px), Fit to Width |
| Move | Drag the picture to another paragraph, or into another pane |
| Crop | Right-click → Crop…, then drag a box and adjust its corners. The original file is kept |
| Copy the text in it | Right-click → Copy Text from Image |
| Put the text in the note | Right-click → Insert Text Below |
| Search the text in it | Automatic: just search |

Text recognition uses Apple's Vision framework in the background, detects the language itself, and also reads images added before. A chosen width is saved in plain markdown as `![alt|300](...)`. Web images (`![](https://...)`) are shown and can be resized and moved, but not cropped or read.

## Organising notes

### Tags

- Write `#tag` anywhere in a note. `#work/atlas` nests, and `#reading list#` makes a multi-word tag.
- The sidebar builds the tag tree with note counts.
- Right-click a tag to **rename** or **delete** it across every note. The notes are kept.
- A new note created while viewing a tag is tagged with it.
- ⌘-click a tag in a note to show its notes.

### Links

- `[[Note title]]` links notes, and `[[Note title|shown text]]` changes what is displayed.
- ⌘-click follows a link (⌥⌘-click opens it in a split). If the note does not exist yet, it is created.
- **Backlinks** in the Info panel list every note that links here.

### Views and note actions

The sidebar has **Notes**, **Todo** (every note with an open task), **Untagged**, **Locked** (when you have any), your tags, **Archive** and **Trash**. Pinned notes stay on top.

Right-click a note, or use the **⋯** button, for: Pin, Open in Split, Focus Mode, Info, Archive, Lock or Remove Lock, Duplicate, Export as Markdown, Export as HTML, Print / Save as PDF, Copy Markdown and Move to Trash.

### Daily note

⇧⌘D opens today's note, titled `YYYY-MM-DD` and tagged `#daily`, creating it if needed.

### Info panel

⇧⌘I shows word count, characters, reading time, created and modified dates, a clickable **outline** of headings, backlinks and version history.

<p align="center">
  <img src="docs/screenshots/inspector.png" alt="Info panel in dark mode with outline, backlinks and history">
</p>

## Finding things

### Search

⌘F searches the view you are in. Results are ranked, titles count for more, matches are highlighted, and text found inside pictures is included.

<p align="center">
  <img src="docs/screenshots/search.png" alt="Search results with highlighted matches">
</p>

| Type | To find |
| --- | --- |
| `atlas` | Words starting with "atlas" (accents are ignored) |
| `"design review"` | That exact phrase |
| `atlas -draft` | "atlas" but not "draft" (needs at least one word to include) |
| `#work` | Notes tagged `work` or anything under it |
| `@title atlas` | Matches in titles only |
| `@todo` | Notes with open tasks |
| `@untagged` | Notes with no tags |
| `@images` | Notes with pictures |
| `@pinned` | Pinned notes |
| `@locked` | Locked notes |

Operators combine, for example `#work @todo budget`.

### Open Quickly

⌘J jumps to any note, including archived ones. Return opens it, ⌘Return opens it in a split.

<p align="center">
  <img src="docs/screenshots/quick-open.png" alt="Quick open palette filtering notes as you type">
</p>

## Windows, panes and focus

### Split panes

Open up to **four** notes at once with `⌘\`. Drag a divider to resize, double-click it to even the sizes out, and switch between side-by-side and stacked with `⇧⌘\`. ⌘-click a note in the list to open it in a split. The layout is remembered.

<p align="center">
  <img src="docs/screenshots/split.png" alt="Two notes open side by side">
</p>

The sidebar and note list can be hidden (⌥⌘S, ⌥⌘L) or dragged wider.

### Focus mode

⇧⌘F hides everything but the page, in the style of iA Writer. Esc leaves.

- Highlight the current **sentence**, **paragraph**, or nothing.
- **Typewriter scrolling** keeps the line you are writing in the middle.
- **Syntax highlighting** colours nouns, verbs, adjectives, adverbs and conjunctions (English).
- Word count, reading time and **words added this session**.
- Its own font if you like, and controls that fade away while you type.

<p align="center">
  <img src="docs/screenshots/focus.png" alt="Focus mode highlighting a single sentence">
</p>

## Privacy and locked notes

Lock any note with a password of at least four characters (Argon2id key derivation, AES-256-GCM encryption). The text is encrypted on disk and in sync, left out of search, and its earlier versions are deleted. A password is asked again after you leave the note. **There is no password recovery.**

Opt in to **Touch ID** and the password is kept in your login keychain, released only after the Touch ID or Mac password prompt.

<p align="center">
  <img src="docs/screenshots/locked.png" alt="A locked note asking for its password">
</p>

> **What a lock does not cover.** The title stays visible. Pictures in a locked note remain ordinary files in the attachments folder (and in the sync folder), and any text already recognised in them stays unencrypted in the database. Do not rely on locking to hide a screenshot.

Everything lives on your Mac. Cub makes no accounts and sends no analytics. It reaches the network only to show a web image you linked, and links you ⌘-click open in your browser.

## History, trash and backups

- **Version history**: while you edit, an earlier copy is kept at most every five minutes, up to 100 per note. Preview one in the Info panel and restore it.
- **Trash**: restore notes or delete them forever. Notes older than 30 days in the Trash are removed when Cub starts.
- **Automatic backups**: one copy of the database per day, the newest seven kept in `backups/`.
- **Manual backup**: Settings → Back up database.

## Sync, import and export

### Sync between Macs

Choose a folder in Settings (iCloud Drive, Dropbox, Syncthing and so on). Cub writes one JSON file per note plus the attachments into a `Cub` folder there; the database itself is never synced.

- Runs at launch, when the window regains focus, shortly after edits and every five minutes, or on demand with **Sync now**.
- If a note was edited on two Macs, **both versions are kept**: the older becomes a "conflict copy".
- A deletion travels only when you delete a note for good, and never overrides a newer edit.
- Locked notes sync encrypted.
- Settings and your saved templates are not synced.

### Import and export

| Action | What you get |
| --- | --- |
| Import Markdown files… | One note per `.md`, `.markdown` or `.txt` file |
| Export as Markdown | The note as typed, with pictures embedded in the file |
| Export as HTML | A self-contained page with equations, figures, fonts, colours and pictures inside |
| Print / Save as PDF (⌘P) | The rendered note through the macOS print sheet |
| Copy Markdown | The note on your clipboard |
| Export all as Markdown… | A folder of `.md` files plus `attachments/` (locked and trashed notes are skipped) |

## Appearance and settings

**Seven themes**: Light, Paper, Graphite, Midnight, Solarized Dark, Nord and Ink (OLED). Pick one for light and one for dark, or let Cub follow the system.

<p align="center">
  <img src="docs/screenshots/themes.png" alt="Gallery of the seven themes" width="760">
</p>

| Setting | Choices |
| --- | --- |
| Font | System, iA Writer Quattro, Duo or Mono, New York |
| Size and line height | 13 to 24 px, and 1.3 to 2.0 |
| Text width | Narrow, medium, wide, full |
| Editor | Hide markdown syntax, spell check |
| Focus mode | Highlight scope, typewriter scrolling, syntax highlighting, focus font |

<p align="center">
  <img src="docs/screenshots/settings.png" alt="Settings: appearance, editor and focus mode" width="49%">
  <img src="docs/screenshots/settings-data.png" alt="Settings: sync, data and shortcuts" width="49%">
</p>

## Mac integration

- Native menu bar and right-click menus, sidebar vibrancy, traffic lights in the title bar.
- **Quick note from any app**: ⇧⌘Space brings Cub forward with a new note.
- Closing the window hides it; the Dock icon brings it back.
- Window size, position and pane layout are remembered.
- Touch ID, Keychain and Vision text recognition.

## Keyboard shortcuts

### Notes and windows

| Action | Shortcut |
| --- | --- |
| New note / new note in split | ⌘N / ⇧⌘N |
| Today's note | ⇧⌘D |
| Quick note from anywhere | ⇧⌘Space |
| Open Quickly (in split) | ⌘J (⌘Return) |
| Search notes / find in note | ⌘F / ⌥⌘F |
| Pin or unpin | ⇧⌘P |
| Move to Trash or restore | ⇧⌘⌫ |
| Print / Save as PDF | ⌘P |
| Settings | ⌘, |
| Close dialog, pane or window | ⌘W |
| Leave focus mode or close a dialog | Esc |
| Quit | ⌘Q |

### View

| Action | Shortcut |
| --- | --- |
| Split pane | ⌘\ |
| Split direction | ⇧⌘\ |
| Previous / next pane | ⌥⌘← / ⌥⌘→ |
| Focus mode | ⇧⌘F |
| Info panel | ⇧⌘I |
| Sidebar / note list | ⌥⌘S / ⌥⌘L |

### Formatting

| Action | Shortcut |
| --- | --- |
| Bold, italic | ⌘B, ⌘I |
| Strikethrough, inline code | ⇧⌘X, ⌘E |
| Link | ⌘K |
| Heading 1 to 6 | ⌘1 to ⌘6 |
| Todo | ⌘T |
| Highlight, underline | ⇧⌘H, ⌘U |
| Inline math, LaTeX block | ⇧⌘M, ⌥⌘M |
| Insert template | ⇧⌘T |
| Align table | ⌥⌘T |
| Follow link or tag | ⌘-click (⌥⌘-click opens a note in a split) |
| Select next occurrence | ⌘D |
| Move line up or down | ⌥↑ / ⌥↓ |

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
pnpm test                 # parser, tags, sentences, formatting, LaTeX engine and every built-in template (vitest)
cargo test --manifest-path src-tauri/Cargo.toml   # store, search, encryption, sync, backups
pnpm check                # typecheck, tests, web build and Rust tests in one go
```

GitHub Actions runs the same steps on every push to `main` and on pull requests.

### Where your data lives

`~/Library/Application Support/app.local.cub/` holds `cub.db`, `attachments/` and `backups/`.

## How it is built

| Layer | Tech |
| --- | --- |
| Shell | Tauri 2 (Rust), native menus, window vibrancy |
| UI | React 19, Zustand, Vite |
| Editor | CodeMirror 6 with custom live-preview, LaTeX, image and focus extensions |
| LaTeX | KaTeX for equations; TeX (TikZJax build, WebAssembly) in a Web Worker for figures; dvi2html to SVG, sanitised with DOMPurify |
| Storage | SQLite with FTS5 (rusqlite, bundled) |
| Crypto | Argon2id + AES-256-GCM per locked note |
| macOS APIs | Vision (text recognition), LocalAuthentication (Touch ID), Keychain |

```
src/            React app: components, editor extensions, LaTeX, store, markdown parsing
src-tauri/src/  Rust: store, crypto, sync, OCR, biometrics, backups, native menu
public/         Bundled fonts and the TeX engine
docs/           README images
```

**Performance.** The note list loads 80 rows at a time. The Info panel, Settings, template picker, crop tool and export renderer load on first use, the TeX engine only when a note needs it, and the part-of-speech tagger only when syntax highlighting is on.

## Limits and good to know

- Cub is for Macs only. There is no iPhone, iPad, Windows or web version, and no shared editing.
- Only the TeX packages bundled with the app are available. The engine has no non-Latin fonts: accents and common symbols are transliterated, and other scripts will not typeset correctly in figures.
- Text recognition depends on Apple Vision working on your Mac.
- Quit with ⌘Q so pending edits are saved.
- Database backups do not include pictures. Use Export all, or back up the data folder.

### Licences of bundled parts

The LaTeX engine adds about 6 MB of files (TeX binary, format dump, TeX Live support files and math fonts). The DVI to SVG converter, dvi2html, is **GPL-3.0**; the TeX engine port and TeX Live files carry their own licences (LPPL and others). The iA Writer fonts in `public/fonts` are under the SIL Open Font License 1.1.
