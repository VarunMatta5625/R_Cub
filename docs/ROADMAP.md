# Cub roadmap

Items 0 to 3, 4.1 to 4.7, 6 and 7 were chosen and built (December 2026). They have unit tests and have been tried in a packaged test build; the bugs found there are fixed. Item 5 (search by meaning) is built and **kept** after measurement. Item 4.8 is planned only.

Still untried in the packaged app: a Touch ID finger press, trackpad pinch on a plot, sync between two Macs, Finder drag and drop, and opening an annotated PDF copy in Preview.

Sizes are rough: S (hours), M (a day or two), L (several days or more).

## Answers that shaped the build

- Flashcards come only from notes tagged `#flashcards`.
- Only labelled equations are numbered.
- PDF marks: highlight, underline, arrow and box. No freehand drawing.
- Pages show inside notes, with both text wrapping and a side-by-side block, switched per page.
- Search covers selectable text in PDFs; scanned PDFs only need to open.
- English only. No deadline.

## Todo list

### 0. Fix first: done

- [x] **0.1** Marks work around `$...$`.
- [x] **0.2** Locked notes encrypt their attachments, annotations and recognised text.
- [x] **0.3** Manual backups include attachments. Automatic daily backups still hold the database only.
- [x] **0.4** Text recognition works on this Mac; the earlier failure no longer reproduces.

### 1. Flashcards with spaced repetition: done

- [x] `Q :: A` and spoiler cards from notes tagged `#flashcards`; sub-tags are decks.
- [x] Review screen with FSRS scheduling, daily limits, due count in the sidebar, "Open note".
- [x] Progress synced, backed up and kept across small edits. Trashed and locked notes are left out.

Not built: reverse cards, multi-line cards, cloze deletions, statistics, Anki export.

### 2. Equation numbering and cross-references: done

- [x] Labelled equations are numbered per note; `\eqref` and `\ref` with jump, preview and completion.
- [x] Same numbers in the editor, HTML export and print.

### 3. PDFs: built

- [x] Attach by drag, paste or menu; viewer pane with thumbnails, zoom, page jump, find and text selection.
- [x] Chosen pages inside notes: full width, text wrap left or right, side by side.
- [x] Highlight, underline, arrow, box; list, undo, delete, quote into note, annotated copy.
- [x] Page links, snip to picture, search in selectable text.
- [x] Tried in the packaged app: viewer, attaching, dialogs, annotated copy (read with PDFKit) and a 1278-page file.
- [ ] Try in the packaged app: drag and drop from Finder, Preview opening an annotated copy.

Not built: strikethrough, oval, line, freehand, text boxes, sticky notes, moving or resizing a mark (delete and redraw), reading scanned pages.

### 4. Writing and editing: 4.1 to 4.7 built

- [x] **4.1 Footnotes**: numbered by first mention, hover preview, jumps both ways, insert command, export.
- [x] **4.2 Callout boxes**: note, tip, warning, definition, theorem, example; optionally foldable.
- [x] **4.3 Fold headings**: arrows, shortcuts, fold all, remembered on this Mac without changing the text.
- [x] **4.4 Table editor**: editable grid with Tab, add, remove, reorder and align; saved as ordinary markdown.
- [x] **4.5 Whole-note templates**: lecture, lab report, meeting and your own, with date, time and title placeholders; synced.
- [x] **4.6 Embeds**: `![[Note]]` and `![[Note#Heading]]` shown read-only with a link; loops stopped; locked notes never shown; included in export and print.
- [x] **4.7 Picture captions**: `^ ` line under a picture, math allowed, labelled figures numbered and referenced.
- [ ] **4.8 Mermaid diagrams** (S-M): fenced `mermaid` blocks, loaded only when used, follow the theme, work offline and in export. Adds noticeably to app size.

### 5. Search by meaning with a local model: built

- [x] A "Related by meaning" list under the word results, up to five notes with the passage that matched.
- [x] all-MiniLM-L6-v2 bundled with the app, run on the CPU by candle (Rust). Fetched with `scripts/fetch-model.sh`.
- [x] Notes, and the text of their pictures and PDFs, are read in the background; only changed passages are read again.
- [x] Locked and trashed notes are never read; locking removes a note's vectors at once; can be turned off.

Decisions taken while building: the model runs in Rust, not in the web view; passages are cut from the word-search index; vectors are one byte per number, stay in the local database and are not synced; a result needs a similarity of at least 0.25 (chosen on the first test set, not the held-out one); searches with quotes, `-exclusions` or `@title` get no related list.

The choice of model, as measured before building:

### Quality test results (December 2026)

40 one-sentence study-note passages and 24 queries worded differently from them. Small and hand-written, so treat it as a first filter, not a measure of quality on real notes.

| Model | Right passage first | In the top 3 | Model file |
| --- | --- | --- | --- |
| Apple `NLEmbedding` | 7 of 24 | 11 of 24 | built in |
| Apple `NLContextualEmbedding` (token average) | 7 of 24 | 10 of 24 | built in |
| all-MiniLM-L6-v2 (8-bit) | 20 of 24 | 24 of 24 | 23 MB |
| bge-small-en-v1.5 (8-bit) | 20 of 24 | 24 of 24 | 34 MB |

The Apple options are not good enough. MiniLM is the candidate: same score as bge-small in this test, and smaller.

Rules: nothing leaves the Mac; locked notes are never indexed; can be turned off.

### Keep or drop (written before the build was measured)

The feature is kept only if all of these hold; otherwise it is removed.

1. On a held-out set of multi-paragraph notes and differently worded questions, the right note is in the Related list (top 3) for at least 75% of questions and first for at least 60%.
2. For questions that no note answers, Related is empty for at least 7 in 10.
3. It finds clearly more than word search does on the same questions.
4. A query answers in under 300 ms in the packaged app, and typing is not slowed while indexing.
5. Word search results are unchanged, and locked or trashed notes never appear.

### Result: kept

| Check | Measured |
| --- | --- |
| Held-out set (32 notes, 36 questions) | right note first for 35, in the top 3 for 36 |
| Unanswerable questions left empty | 9 of 10 |
| Word search on the same questions | 0 of 36 (it needs every word to appear) |
| Query time in the app | results shown within 0.45 s of the last key, 0.3 s of which is the deliberate pause |
| Reading a 1278-page textbook (4,700 passages) | about 1.5 minutes with the app in front, 4.5 minutes in the background; two cores, once |
| App size | about 14 MB to 107 MB |
| Memory of the app process | about 60 MB without the model, 240 MB once it is loaded, up to 370 MB while reading |

The test questions were written by the same author as the feature, so real notes will do somewhat worse. While the textbook was being read, 300 typed characters all appeared on screen within 0.15 s of the last key and were saved exactly. With the textbook indexed, three unrelated searches showed nothing, and a search about deadlock listed the textbook first, though the passage shown was a general one from chapter 1.

### 6. Plot sliders: built

- [x] `plot` code blocks: sliders with range, step and unit; up to six curves; axis titles and legend.
- [x] Redraws while dragging; the TeX engine is not involved.
- [x] Zoom, pan, read a point's value.
- [x] Names from calculator blocks above can be used.
- [x] Gaps at undefined values and asymptotes.
- [x] Reset, and Save values into the note. Export and print show a still picture of what is on screen.
- [x] Errors in the same red box as LaTeX.

Decisions taken while building: the fence is ```` ```plot ```` rather than `|||graph`, since `|||` blocks are LaTeX; the slider arguments are min, max, start, step; positions are saved only on request. Not built: parametric, polar, data points, implicit curves, 3D. Pinch zoom is untested in the packaged app.

### 7. Calculator lines with units: built

- [x] `calc` code blocks; a line ending in `=` shows formula, substituted values and result.
- [x] Units and conversions; a mismatch is an error. Names carry down the note.
- [x] Constants, significant figures and scientific notation settings, results follow changed inputs.

Decisions taken while building: results are shown in place and not written into the note; a unit is read only straight after a number or after `to`. Not built: solving for an unknown, algebra. Plot sliders (item 6) can later read the same variables.

## How the items affect each other

| Item | Needs | New data to sync | Locked-note concern |
| --- | --- | --- | --- |
| Meaning search | PDF and picture text | none (rebuilt per Mac) | Never read |

## Open questions

**Writing items**
- Is Mermaid (4.8) wanted?
