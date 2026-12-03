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

Cub is a personal, desktop-only (macOS 12+) app. Notes are plain markdown stored in one local SQLite file. No account, no server, no telemetry, and LaTeX renders offline. Built with Tauri 2, React, CodeMirror 6 and SQLite (FTS5), it ships as a `.app` of about 107 MB, most of it the language model that powers [search by meaning](#search-by-meaning).

> **About the screenshots.** They show the packaged app running on macOS, filled with sample notes, a sample picture and a sample PDF made for the purpose.

## Contents

**Start here**

- [Install Cub](#install-cub)
- [Your first five minutes](#your-first-five-minutes)
- [What you can use it for](#what-you-can-use-it-for)

**Guides**

1. [Write and format](#1-write-and-format)
2. [Add pictures](#2-add-pictures)
3. [Organise your notes](#3-organise-your-notes)
4. [Find things](#4-find-things)
5. [Work side by side, or with no distractions](#5-work-side-by-side-or-with-no-distractions)
6. [Write math and draw diagrams](#6-write-math-and-draw-diagrams)
7. [Calculate and plot](#7-calculate-and-plot)
8. [Read and annotate PDFs](#8-read-and-annotate-pdfs)
9. [Study with flashcards](#9-study-with-flashcards)
10. [Lock private notes](#10-lock-private-notes)
11. [Keep your notes safe and in step](#11-keep-your-notes-safe-and-in-step)
12. [Make it yours](#12-make-it-yours)

**Look it up**

- [Keyboard shortcuts](#keyboard-shortcuts)
- [Limits and good to know](#limits-and-good-to-know)
- [For developers](#for-developers)

## Install Cub

There is no ready-made download yet, so you build the app once from this repository. You need macOS 12 or later, [Rust](https://rustup.rs), Node.js and [pnpm](https://pnpm.io). In Terminal, inside the project folder:

```sh
pnpm install
sh scripts/fetch-model.sh   # once, before any build or test: downloads the 91 MB search-by-meaning model
pnpm tauri dev      # development, with hot reload
pnpm tauri build    # produces src-tauri/target/release/bundle/macos/Cub.app
```

Copy `Cub.app` to `/Applications` to install it. The app is ad-hoc signed, so on first launch you may need to right-click it and choose Open.

## Your first five minutes

Follow these in order. By the end you have used the parts of Cub you will need every day.

1. **Make a note.** Press **⌘N** and type `# Shopping`. The first line is the note's title. There is no Save button: Cub saves as you type.
2. **Format as you go.** Type `Buy **fresh** bread`. The word turns bold, and the stars hide once your cursor leaves the line.
3. **Add a to-do.** Press Return, then **⌘T**, and type `Call the bakery`. Click the checkbox when it is done.
4. **Tag it.** Click at the end of the bread line, type a space and then `#home/errands`. The tag appears in the sidebar, nested under `home`. A tag can go anywhere in a note.
5. **Link another note.** After the tag, type a space and `[[Recipes]]`, then ⌘-click the link. The note does not exist yet, so Cub creates it.
6. **Find it again.** Press **⌘F** and type `bread`. Or press **⌘J**, start typing a title, choose the note with ↑ ↓ and press Return.
7. **See what links here.** Open Recipes again and press **⇧⌘I**. Shopping is listed under Backlinks; the same panel holds the outline and earlier versions.

<p align="center">
  <img src="docs/screenshots/hero-light.png" alt="The Cub window: sidebar with tags, note list, editor and Info panel">
</p>

| Part of the window | What it is for |
| --- | --- |
| **Sidebar** (left) | Views such as Notes and Todo, your tags, Archive, Trash and Settings. Hide it with ⌥⌘S |
| **Note list** | The notes in the chosen view, with the search box above. Hide it with ⌥⌘L |
| **Editor** | The note you are writing. Split it into up to four panes with `⌘\` |
| **Info panel** (right, ⇧⌘I) | Word count, outline, backlinks and history |

Prefer the mouse? Formatting commands are in the **Format** menu, and right-clicking a note lists what you can do with it.

## What you can use it for

| Use it as | What does the work |
| --- | --- |
| **Lecture and study notes** | Inline and display math, numbered equations, highlights, flashcards, outline, search by meaning |
| **Reading lecture slides and papers** | PDF pages inside notes, annotation, quotes with page links, search |
| **Physics and engineering notebook** | Plots with sliders, function and data plots, 3D surfaces, circuit diagrams, geometry figures |
| **Chemistry notebook** | `\ce{...}` reactions and drawn structures with chemfig |
| **Maths homework and handouts** | Theorem and proof blocks, commutative diagrams, then Print / Save as PDF or HTML export |
| **Computer science notes** | Syntax-highlighted code blocks, flowcharts, trees, state machines, neural network sketches |
| **Personal wiki or Zettelkasten** | `[[wiki links]]`, backlinks, nested tags, quick switcher |
| **Journal** | One keystroke for today's note, with passwords and Touch ID for private entries |
| **To-do and project tracker** | Task lists, the Todo view across every note, pinning and archive |
| **Meeting notes** | Quick note from any app, split panes to read the agenda while writing minutes |
| **Worked problems and lab calculations** | Calculator blocks with units that show formula, values and result |
| **Writing desk** | Focus mode, typewriter scrolling, part-of-speech colouring, session word count |
| **Screenshot and receipt box** | Paste pictures, then search for the words inside them |
| **Snippet library** | Fenced code in many languages, instant search, Copy Markdown |

## 1. Write and format

Type ordinary markdown, or use the Format menu. Either way the note stays plain text.

### Live-preview markdown

Cub hides markdown syntax and shows the result as you type. The marks reappear on the line your cursor is on, so the file stays plain markdown. The hiding can be turned off in Settings.

| Element | Details |
| --- | --- |
| Headings | Levels 1 to 6, and underlined (setext) headings |
| Text styles | Bold, italic, strikethrough, inline code |
| Lists | Bulleted, numbered and task lists; Return continues the list |
| Checkboxes | Click to tick or untick; finished tasks are dimmed |
| Quotes | Return on an empty quote line leaves the quote |
| Code blocks | Fenced blocks with syntax highlighting for many languages |
| Tables | An editable grid, saved as ordinary markdown (see [Tables](#tables)) |
| Rules, links, URLs | Horizontal rules, markdown links and bare URLs; ⌘-click opens a web link in your browser |

### Editing helpers

- **Autocomplete** for tags after `#`, note titles after `[[`, and LaTeX commands after `\` inside math.
- **Find in note** (⌥⌘F), with replace and multiple selections.
- **Autosave** a quarter of a second after you stop typing, and again when focus leaves the editor.
- **Spell check** and autocorrect, switchable in Settings.
- **Blank notes tidy themselves up**: an empty note is discarded when you leave it.
- **Undo and redo**, Tab to indent.

<p align="center">
  <img src="docs/screenshots/writing.png" alt="A lecture note with a footnote preview, a definition callout, a table grid and an embedded section of another note with a numbered equation">
</p>

### Highlights and text marks

<p align="center">
  <img src="docs/screenshots/marks.png" alt="Highlights, coloured text, underline, superscript, keycaps, small caps, a spoiler and a chemical structure">
</p>

Select some text and press **⇧⌘H** to highlight it or **⌘U** to underline it; the Format menu has the rest. You can also type a mark yourself: wrap text in it, optionally followed by a colour in angle brackets. Marks can be nested and can hold math, so `<?$E = mc^2$?>` blurs a formula.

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

The Format menu has Highlight and Text Color submenus, Lighter Shade, Darker Shade and the other marks. Using the same command again removes the mark.

### Tables

A table shows as a grid. Insert one from Format → Insert Table, or type it as markdown.

| Do this | How |
| --- | --- |
| Edit a cell | Click it and type. Math, bold and highlights work inside cells |
| Move between cells | Tab and ⇧Tab; Return and ↑ ↓ move down or up. Tab or Return past the last cell adds a row |
| Add a row or column | The **+** bars under and beside the table |
| Insert, move, delete, align | Right-click a cell |
| Edit the markdown itself | Right-click → Edit as Text; the grid returns when the cursor leaves |

The note always holds a normal pipe table, so it stays readable elsewhere. A `|` typed in a cell is saved as `\|`. Inside math it is left alone, so `$|x|$` and `$P(A|B)$` work as written. Tables inside quotes or callouts stay as text.

### Callouts

Start a quote with a type in brackets to turn it into a box:

```markdown
> [!theorem] Pythagoras
> $a^2 + b^2 = c^2$
```

The types are `note`, `tip`, `warning`, `definition`, `theorem` and `example`; any other word looks like a note. Add `-` after the bracket (`> [!example]-`) for a callout that starts folded, or `+` for one that can fold but starts open. Format → Insert Callout wraps the selected lines.

### Folding

An arrow appears beside a heading when you point at its line. Click it to fold the section under it. ⌥⌘[ and ⌥⌘] fold and unfold at the cursor; ⌃⌥[ folds every heading and ⌃⌥] unfolds everything (also in the View menu). Folded headings are remembered on this Mac, and folding never changes the text.

### Footnotes

```markdown
Momentum is conserved.[^1]

[^1]: In a closed system.
```

Format → Insert Footnote adds both parts and puts the cursor where you type the note. Mentions show as numbers in the order they appear, whatever name is in the brackets. Point at a number to read the note, click it to go there, and click the number beside the note to come back. Indent further lines by two spaces. Export lists the notes at the end with links both ways.

### Embeds

Show one note inside another without copying it:

```markdown
![[Waves]]
![[Waves#Wave speed]]
```

On a line of its own, `![[Title]]` shows that note, and `![[Title#Heading]]` (no space before the `#`) one section of it (up to the next heading of the same or a higher level). It is read-only and follows changes to the note, including from another pane or another Mac. Click the coloured title to open the note (⌥-click for a split); click elsewhere in the box to edit the line.

Equation numbers, footnotes and calculator names are those of the note being shown. Embeds can contain embeds, three deep; one that would repeat itself says so. A locked note is never shown, even while unlocked. Export and print include what the embeds show. Search finds the words in the original note, not in the notes that embed it, and the embed counts as a link, so it appears under backlinks.

### Note templates

File → New Note from Template… (⌃⌘N) starts a note from **Lecture**, **Lab report**, **Meeting** or one of your own. `{{title}}` (asked for when you choose), `{{date}}` and `{{time}}` are filled in. To make your own, write a note and choose File → Save Note as Template…. Your templates are synced and backed up. They hold text only, and a locked note cannot become one. ⌘⌫ in the list deletes one of yours.

## 2. Add pictures

Paste or drag an image into a note. It is copied into Cub's own attachments folder.

<p align="center">
  <img src="docs/screenshots/images.png" alt="Cropping a pasted whiteboard picture">
</p>

| Do this | How |
| --- | --- |
| Resize | Drag the corner handle, or right-click: Small (240 px), Medium (400 px), Large (560 px), Fit to Width |
| Move | Drag the picture to another paragraph, or into another pane |
| Crop | Right-click → Crop…, then drag a box and adjust its corners. The original file is kept until you lock the note |
| Copy the text in it | Right-click → Copy Text from Image |
| Put the text in the note | Right-click → Insert Text Below |
| Search the text in it | Automatic: just search |
| Add a caption | Right-click → Add Caption, on a picture that has a line to itself |

A caption is a line starting `^ ` directly under the picture. It can contain math. Add `\label{fig:name}` to number it ("Figure 1"), and write `\ref{fig:name}` anywhere to show that number; point at it for the caption and click to jump. Only labelled figures are numbered, as with equations.

Text recognition uses Apple's Vision framework in the background, detects the language itself, and also reads images added before. A chosen width is saved in plain markdown as `![alt|300](...)`. Web images (`![](https://...)`) are shown and can be resized and moved, but not cropped or read.

## 3. Organise your notes

There are no folders to manage. Tags group notes, links connect them, and the sidebar does the rest.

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

Right-click a note, or use the **⋯** button, for: Pin, Open in Split, Focus Mode, Attach PDF, Info, Archive, Lock or Remove Lock, Duplicate, Save as Note Template, Export as Markdown, Export as HTML, Print / Save as PDF, Copy Markdown and Move to Trash.

<p align="center">
  <img src="docs/screenshots/menu.png" alt="The right-click menu of a note in the list">
</p>

### Daily note

⇧⌘D opens today's note, titled `YYYY-MM-DD` and tagged `#daily`, creating it if needed.

### Info panel

⇧⌘I shows word count, characters, reading time, created and modified dates, a clickable **outline** of headings, backlinks and version history.

<p align="center">
  <img src="docs/screenshots/inspector.png" alt="Info panel in dark mode with outline, backlinks and history">
</p>

## 4. Find things

Use **⌘F** to search for words, and **⌘J** to jump straight to a note.

### Search

⌘F searches the view you are in. Results are ranked, titles count for more, matches are highlighted, and text inside pictures and PDFs is included.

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

The top result is shown as you type, while the keyboard stays in the search box. Press Return to move into the note.

Operators combine, for example `#work @todo budget`.

A very long note, such as one holding a whole textbook PDF, shows a short excerpt around the first match.

### Search by meaning

A moment after you stop typing, a second list, **Related by meaning**, appears under the word results: up to five notes that say what you asked for in other words, each with the passage that matched. So "how plants make food" can find a note about photosynthesis. A small language model inside the app (all-MiniLM-L6-v2) does this on your Mac; nothing is sent anywhere. It reads the same text as word search, including words recognised in pictures and PDFs, never reads locked or trashed notes, and can be turned off in Settings. It works best in English. Searches with quotes, `-exclusions` or `@title` show word results only. `#tag` and `@` filters such as `@todo` narrow both lists. With no word match, Return opens the first related note.

<p align="center">
  <img src="docs/screenshots/related.png" alt="A search with no word match, listing related notes by meaning with the passage that matched">
</p>

In the picture, no note contains all the words typed. The first two results are on the subject; the third is a loose one (see [Limits](#limits-and-good-to-know)).

Notes are read in the background after you write them, on two processor cores. A very large document takes a few minutes the first time (a 1278-page textbook: about 1.5 minutes with Cub in front, 4.5 in the background). Only changed passages are read again. The index stays on this Mac and is not synced.

### Open Quickly

⌘J jumps to any note, including archived ones. It matches words in a note's text as well as its title, and lists pinned notes first, so check the highlighted title before you press Return. ⌘Return opens the note in a split.

<p align="center">
  <img src="docs/screenshots/quick-open.png" alt="Quick open palette filtering notes as you type">
</p>

## 5. Work side by side, or with no distractions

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

## 6. Write math and draw diagrams

Try this first:

1. In a sentence, type `$E = mc^2$`. It turns into math when the cursor moves away.
2. On an empty line, type `$$ \int_0^1 x^2 \, dx = \tfrac13 $$` for a centred equation.
3. Press **⇧⌘T**, search for "flowchart" and press Return to insert a ready-made diagram. Change its labels and watch the preview.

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

### Numbered equations and references

An equation gets a number only when you give it a label. Everything else stays unnumbered.

```text
$$ F = ma \label{eq:newton} $$

From \eqref{eq:newton} the acceleration follows.
```

- Labelled equations are numbered from the top of the note, and the numbers update as you edit.
- `\eqref{eq:newton}` shows `(1)` and `\ref{eq:newton}` shows `1`, in text or inside math.
- Hover a reference to preview the equation, click it to jump there, ⌥-click to edit the reference.
- In `align`, `gather` and similar environments each labelled line gets its own number. An explicit `\tag{...}` is used as the number.
- A missing label shows `(??)`, and a label used twice is flagged under the equation.
- Typing `\eqref{` offers the labels in the note. Numbers and links carry into HTML export and print.

Labels inside whole documents and drawings are left to TeX.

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

## 7. Calculate and plot

Let a note do your arithmetic, with units, and draw the result.

### Calculations

1. Choose Format → Math and Diagrams → **Calculation Block**.
2. Type one definition per line.
3. End a line with `=` to see it worked out, then move the cursor out of the block.

For example:

````markdown
```calc
u = 3 m/s
a = 9.8 m/s^2
t = 2 s
v = u + a*t =
```
````

A line ending in `=` shows its working: the formula, then the values put into it, then the result (22.6 m/s here). The block shows as typeset math while the cursor is elsewhere, and follows every change to its inputs. The results are not written into your text.

| Rule | Meaning |
| --- | --- |
| A unit goes **straight after a number** | `5 km`, `9.8 m/s^2`, `4186 J/(kg K)`. Join units with `/`, `*` or a space |
| A name on its own is a variable or constant | A missing definition is an error, never silently read as a unit |
| Multiply a number by a variable with `*` | `0.5*m*v^2`; `3 m` means three metres even if `m` is also your variable, and a warning says so |
| Convert with `to` | `5 km to miles =`, `90 km/h to m/s =`, `E = h * 5e14 Hz to J =` |
| Names carry down the note | A later block can use anything defined above it |
| Comments | `# text` on its own line or after a line |

**Constants:** `pi`, `e`, `g`, `c`, `h`, `hbar`, `k` or `k_B`, `G`, `q_e`, `m_e`, `m_p`, `N_A`, `R`, `epsilon_0`, `mu_0`, `sigma`. Your own definition of a name replaces the constant. After a number, `g` and `h` mean grams and hours.

**Functions:** `sqrt`, `cbrt`, `nthRoot`, `abs`, `exp`, `log`, `log10`, `log2`, `ln`, trigonometric and hyperbolic functions, `min`, `max`, `mean`, `sum`, `round`, `floor`, `ceil`, `factorial`.

Settings choose the number of significant figures and whether to always use powers of ten. Cub does arithmetic with units; it does not solve equations for an unknown or do algebra. Units that do not match show an error under the block.

### Plots with sliders

<p align="center">
  <img src="docs/screenshots/calc-plot.png" alt="Calculator working for a pendulum period, with a plot below that uses it and has an amplitude slider">
</p>

Choose Format → Math and Diagrams → **Plot with Sliders**, or type a `plot` block, then drag a slider and watch the curve follow:

````markdown
```plot
A = slider(0, 5, 2)
w = slider(0.5, 10, 2)
y = A * sin(w * x)
x: -10 .. 10
```
````

| Line | Meaning |
| --- | --- |
| `A = slider(min, max, start, step)` | A slider; start (default the middle) and step may be left out |
| `y = …` | A curve. Anything that depends on the horizontal variable is drawn, as is any name `y`, `y2`, `y_a`. Up to six |
| `x: -10 .. 10` | The horizontal variable and its range. Any name works: `t: 0 s .. 4` |
| `y: -5 .. 5` | Fixes the vertical range; otherwise it fits the curves and widens as sliders push them. A unit written here, as in `y: -0.2 m .. 0.2 m`, is the unit the axis is shown in |
| `xlabel: …`, `ylabel: …` | Axis titles |
| `# …` | Comment |

Expressions follow the calculator's rules (see [Calculations](#calculations)): the same units, constants and functions, and a plot can use names from `calc` blocks above it. A unit written on one number of a slider or range applies to the rest of it.

On the plot, drag to pan, pinch or use **−** and **+** to zoom, and point to read values. Scrolling still scrolls the note. **Reset** returns to what the block says; **Save values** writes the slider positions into it (undo works). Export and print show a still picture of what is on screen. Slider positions and zoom that are not saved last until you quit, and start again if you edit the block.

Only curves of one variable are drawn: no parametric, polar, data points or 3D (for fixed figures of those, use pgfplots below).

## 8. Read and annotate PDFs

1. **Attach it:** drag or paste a PDF into a note, or use File → **Attach PDF…** (also in the note's ⋯ menu). A new PDF shows its first page.
2. **Open it:** click the page to read the whole PDF beside your note.
3. **Mark it:** select a sentence and press **H** to highlight it.
4. **Keep what matters:** press **Quote** to put the highlighted text in your note, with a link back to its page.

<p align="center">
  <img src="docs/screenshots/pdf.png" alt="A PDF page with text wrapped beside it in a note, and the viewer pane with thumbnails, annotation tools and a highlighted sentence">
</p>

### Pages inside a note

**Pages…** chooses what to show, for example `2, 5-7` (they need not be consecutive) or `all`. Four buttons on the page switch the layout:

| Layout | What it does |
| --- | --- |
| Full width | Chosen pages one under another |
| Text wraps, page left | One page floats on the left and the following text flows around it |
| Text wraps, page right | The same, on the right |
| Side by side | The page with the next paragraph beside it; whatever follows starts below the page |

In the floating layouts, ‹ › steps through the chosen pages. Drag the corner to resize. It is all plain markdown: `![Lecture 3](att:NAME.pdf#pages=2,5-7&view=side&w=320)`.

### Reading and annotating

Click a page (or **Open**) to open the PDF in a pane beside the note: continuous scrolling, thumbnails, page jump, zoom, selectable text and find.

| Annotate | How |
| --- | --- |
| Highlight, underline | Select text and press the button (or H, U). With nothing selected the button stays on and marks each selection |
| Arrow, box | Choose the tool (A, B) and drag |
| Colour | Five colours |
| Delete | Click an annotation and press ⌫, or use the list |
| Undo, redo | ⌘Z, ⇧⌘Z |

Annotations are kept beside the PDF, which is never modified, and appear everywhere that page is shown. The **Annotations** list jumps to each one. **Export annotated copy** writes a new PDF with standard annotations that Preview can read.

There is no freehand drawing.

### From PDF to notes

- **Quote**: puts the highlighted text in the note with a link back to its page.
- **Link this page**: adds `[Lecture 3, p. 4](att:NAME.pdf#page=4)`; ⌘-click it to return.
- **Snip**: drag over part of a page to add it to the note as a picture.
- **Insert pages**: tick thumbnails and insert just those pages.

### Searching inside PDFs

The selectable text of every PDF is searchable with ⌘F in the note list. Open the PDF while a search is active and it jumps to the first matching page. Scanned PDFs can be viewed and annotated but their pages are not read.

## 9. Study with flashcards

Cards come from your notes, and **only from notes tagged `#flashcards`**. Nothing else ever becomes a card.

### Make your first cards

1. Add `#flashcards` anywhere in a note. Use `#flashcards/physics` to put its cards in a deck called "physics".
2. Write cards in either form, one per line:

| You write | The question | The answer |
| --- | --- | --- |
| `Unit of force :: newton` | Unit of force | newton |
| `Energy is <?$E = mc^2$?>.` | Energy is [ … ]. | the formula |

3. A line that holds only a spoiler uses the line above it as the question.
4. Open **Review** in the sidebar (or ⌥⌘R).

Example:

```text
# Mechanics

Unit of force :: newton
Newton's second law: <?$F = ma$?>

#flashcards/physics
```

`::` inside code or math is ignored. Cards can contain math, chemistry, marks and pictures.

### Reviewing

Space shows the answer, then 1 to 4 grade it: Again, Hard, Good, Easy. Each button shows when the card would return. Scheduling uses [FSRS](https://github.com/open-spaced-repetition/ts-fsrs). Choose all cards, one deck or one note, and **Open note** jumps to the card's line.

<p align="center">
  <img src="docs/screenshots/flashcards.png" alt="Reviewing a flashcard: the answer shown, with Again, Hard, Good and Easy and when each would return">
</p>

The sidebar shows how many cards are due. Daily limits (20 new, 200 reviews by default) are in Settings.

Progress is stored in the database, synced and backed up. It survives edits to the answer or the question; changing both makes a new card. Archived notes still count; trashed and locked notes do not.

## 10. Lock private notes

1. Right-click a note (or use **⋯**) and choose **Lock**.
2. Type a password of at least four characters. **There is no password recovery.**
3. Leave the note. Opening it again asks for the password.
4. To undo it, choose **Remove Lock** from the same menu.

A lock uses Argon2id key derivation and AES-256-GCM encryption. The text is encrypted on disk and in sync, left out of search, and its earlier versions are deleted. Pictures and files the note no longer shows, such as the original of a cropped picture, are **permanently deleted**, unless another unlocked note uses them.

Opt in to **Touch ID** and the password is kept in your login keychain, released only after the Touch ID or Mac password prompt.

<p align="center">
  <img src="docs/screenshots/locked.png" alt="A locked note asking for its password">
</p>

Pictures and PDFs in a locked note are encrypted too, together with their annotations, and the text recognised in them is removed from the database. Anything you add while the note is unlocked is encrypted as it arrives.

> **What a lock does not cover.**
> - The title stays visible.
> - A file that an unlocked note (or its history) also uses stays readable, because that note needs it.
> - Notes locked with an earlier version of Cub get their files encrypted the next time you unlock them. Until every locked note has been opened once, readable originals are kept.
> - Daily database backups made before locking still hold the old text.
> - Files you exported, and copies other software made of the folder, are not affected.

Everything lives on your Mac. Cub makes no accounts and sends no analytics. It reaches the network only to show a web image you linked, and links you ⌘-click open in your browser.

## 11. Keep your notes safe and in step

### History, trash and backups

- **Version history**: while you edit, an earlier copy is kept at most every five minutes, up to 100 per note. Preview one in the Info panel and restore it.
- **Trash**: restore notes or delete them forever. Notes older than 30 days in the Trash are removed when Cub starts.
- **Automatic backups**: one copy of the database per day, the newest seven kept in `backups/`.
- **Manual backup**: Settings → Back up database. The attached pictures and PDFs are copied to a folder beside it. Automatic backups hold the database only.

### Sync between Macs

1. On the first Mac, open Settings (⌘,) → **Choose folder…** and pick a folder that is already shared between your Macs (iCloud Drive, Dropbox, Syncthing and so on).
2. On the other Mac, choose the same folder.

Cub writes one JSON file per note plus the attachments into a `Cub` folder there; the database itself is never synced.

- Runs at launch, when the window regains focus, shortly after edits and every five minutes, or on demand with **Sync now**.
- If a note was edited on two Macs, **both versions are kept**: the older becomes a "conflict copy".
- A deletion travels only when you delete a note for good, and never overrides a newer edit.
- Locked notes sync encrypted, as do their files.
- PDF annotations and flashcard progress sync too.
- Settings and your saved LaTeX block templates are not synced.

### Import and export

| Action | What you get |
| --- | --- |
| Import Markdown files… | One note per `.md`, `.markdown` or `.txt` file |
| Export as Markdown | The note as typed, with pictures embedded in the file |
| Export as HTML | A self-contained page with equations, calculator working, callouts, footnotes, captions, figures, fonts, colours, pictures and the shown PDF pages (with annotations) inside |
| Print / Save as PDF (⌘P) | The rendered note through the macOS print sheet |
| Copy Markdown | The note on your clipboard |
| Export all as Markdown… | A folder of `.md` files plus `attachments/` (locked and trashed notes are skipped) |

## 12. Make it yours

Open Settings with **⌘,**.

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
| Search | Search by meaning on or off |
| Focus mode | Highlight scope, typewriter scrolling, syntax highlighting, focus font |
| Calculator | Significant figures, always scientific notation |
| Flashcards | New cards and reviews per day |

<p align="center">
  <img src="docs/screenshots/settings.png" alt="Settings: appearance, editor and focus mode" width="32%">
  <img src="docs/screenshots/settings-study.png" alt="Settings: calculator, search by meaning and flashcards" width="32%">
  <img src="docs/screenshots/settings-data.png" alt="Settings: sync, data and shortcuts" width="32%">
</p>

### Mac integration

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
| New note from template | ⌃⌘N |
| Quick note from anywhere | ⇧⌘Space |
| Open Quickly (in split) | ⌘J (⌘Return) |
| Search notes / find in note | ⌘F / ⌥⌘F |
| Review flashcards | ⌥⌘R |
| In the PDF viewer: highlight, underline, arrow, box | H, U, A, B |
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
| Align table (while editing as text) | ⌥⌘T |
| Fold / unfold at cursor | ⌥⌘[ / ⌥⌘] |
| Fold all headings / unfold all | ⌃⌥[ / ⌃⌥] |
| Follow link or tag | ⌘-click (⌥⌘-click opens a note in a split) |
| Select next occurrence | ⌘D |
| Move line up or down | ⌥↑ / ⌥↓ |

## Limits and good to know

- Cub is for Macs only. There is no iPhone, iPad, Windows or web version, and no shared editing.
- Only the TeX packages bundled with the app are available. The engine has no non-Latin fonts: accents and common symbols are transliterated, and other scripts will not typeset correctly in figures.
- Text recognition depends on Apple Vision working on your Mac.
- Search by meaning finds the right note more reliably than the right passage in a very long document, and sometimes lists a loosely related note. While loaded, its model takes the app from about 60 MB of memory to 240 MB.
- Some PDFs give up their text with words run together, and word search can then miss those words.
- Password-protected PDFs are not supported.
- While the cursor is inside a math or calc block, a click further down can land a line off; clicking again corrects it.
- The floating PDF layouts rely on an internal part of CodeMirror; after upgrading it, check that scrolling past a floating page does not jump.
- Quit with ⌘Q so pending edits are saved.
- Automatic daily backups do not include pictures or PDFs. Use the manual backup, or back up the data folder.

## For developers

Building the app is covered in [Install Cub](#install-cub).

### Tests

```sh
pnpm test                 # parser, tags, formatting, LaTeX, equations, flashcards, PDF references and geometry, tables, footnotes, callouts, captions, calculator (vitest)
cargo test --manifest-path src-tauri/Cargo.toml   # store, search, search by meaning, encryption, sync, backups, PDF text and export
pnpm check                # typecheck, tests, web build and Rust tests in one go
```

GitHub Actions fetches the model and runs the same steps on every push to `main` and on pull requests.

### Where your data lives

`~/Library/Application Support/app.local.cub/` holds `cub.db` (notes and the search indexes), `attachments/` and `backups/`.

### How it is built

| Layer | Tech |
| --- | --- |
| Shell | Tauri 2 (Rust), native menus, window vibrancy |
| UI | React 19, Zustand, Vite |
| Editor | CodeMirror 6 with custom live-preview, LaTeX, image and focus extensions |
| LaTeX | KaTeX for equations; TeX (TikZJax build, WebAssembly) in a Web Worker for figures; dvi2html to SVG, sanitised with DOMPurify |
| Storage | SQLite with FTS5 (rusqlite, bundled) |
| PDF | PDF.js for viewing; PDFKit for page text and annotated copies |
| Flashcards | ts-fsrs scheduling |
| Search by meaning | all-MiniLM-L6-v2 run with candle on the CPU (Accelerate) |
| Calculator | math.js for units and arithmetic, loaded only when a note has a calc block |
| Crypto | Argon2id + AES-256-GCM per locked note |
| macOS APIs | Vision (text recognition), PDFKit, LocalAuthentication (Touch ID), Keychain |

```
src/            React app: components, editor extensions, LaTeX, store, markdown parsing
src-tauri/src/  Rust: store, crypto, sync, OCR, biometrics, backups, native menu
public/         Bundled fonts and the TeX engine
scripts/        Fetches the search-by-meaning model
docs/           README images and the roadmap
```

**Performance.** The note list loads 80 rows at a time. The Info panel, Settings, template picker, crop tool and export renderer load on first use, the TeX engine only when a note needs it, and the part-of-speech tagger only when syntax highlighting is on.

### Licences of bundled parts

The search-by-meaning model, all-MiniLM-L6-v2, is Apache-2.0 and adds about 91 MB.

The LaTeX engine adds about 6 MB of files (TeX binary, format dump, TeX Live support files and math fonts). The DVI to SVG converter, dvi2html, is **GPL-3.0**; the TeX engine port and TeX Live files carry their own licences (LPPL and others). The iA Writer fonts in `public/fonts` are under the SIL Open Font License 1.1.
