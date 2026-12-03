// Flashcards live in ordinary notes. Only notes tagged #flashcards (or #flashcards/<deck>) make cards:
//   Question :: Answer          one card from one line
//   Water is <?H2O?>.           the hidden text is the answer
// A line that is only a spoiler takes the line above it as its question.

import { maskCodeAndLatex, scanFormats, scanLatex } from "./ext";
import { analyze, scan } from "./parse";

export const CARD_TAG = "flashcards";

export interface Flashcard {
  /** Stays the same while the question does, so progress survives edits to the answer or the rest of the note. */
  key: string;
  noteId: string;
  noteTitle: string;
  /** 1-based line in the note. */
  line: number;
  /** Markdown shown first, and after revealing. */
  front: string;
  back: string;
  /** Sub-tag under #flashcards, or "" for none. */
  deck: string;
  /** Identifies the answer, to find the card again when its question was edited. */
  answerId: string;
}

/** Short stable id for a piece of text (FNV-1a). */
export function textId(text: string): string {
  let h = 0x811c9dc5;
  for (const c of text.toLowerCase().replace(/\s+/g, " ").trim()) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

export const isCardTag = (tag: string) => tag === CARD_TAG || tag.startsWith(CARD_TAG + "/");

const LINE_MARKER = /^\s*(?:#{1,6}\s+|>\s*)*(?:(?:[-*+]|\d+[.)])\s+)?(?:\[[ xX]\]\s+)?/;
// "Question :: Answer". A spaced separator wins, so `std::vector :: array` splits where meant.
const SEPARATORS = [/(?<=\s)::(?=\s)/, /(?<![:<])::(?![:>])/];
const BLANK = "**[ … ]**";

export function extractCards(noteId: string, body: string): Flashcard[] {
  const tags = scan(body).filter((t) => t.kind === "tag" && isCardTag(t.value));
  if (!tags.length) return [];
  const deck = tags.map((t) => t.value.slice(CARD_TAG.length + 1)).find(Boolean) ?? "";
  const noteTitle = analyze(body).title;

  // The note's own tags are not part of any question or answer.
  let text = body;
  for (const t of [...tags].reverse()) text = text.slice(0, t.from) + " ".repeat(t.to - t.from) + text.slice(t.to);

  const spans = scanLatex(text);
  const masked = maskCodeAndLatex(text, spans).split("\n");
  const spoilers = scanFormats(text, spans).filter((f) => f.mark === "?");
  const lines = text.split("\n");

  const cards: Flashcard[] = [];
  const seen = new Map<string, number>();
  const add = (line: number, front: string, back: string, answer: string) => {
    const id = textId(front);
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    cards.push({ key: noteId + "/" + id + (n ? "-" + n : ""), noteId, noteTitle, line, front, back, deck, answerId: textId(answer) });
  };

  let offset = 0;
  let previous = "";
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const start = offset;
    offset += raw.length + 1;
    const clean = raw.replace(LINE_MARKER, "").trim();
    const separator = SEPARATORS.map((s) => s.exec(masked[i])).find(Boolean);
    const hidden = spoilers.filter((f) => f.from >= start && f.to <= start + raw.length);
    if (separator) {
      const front = raw.slice(0, separator.index).replace(LINE_MARKER, "").trim();
      const back = raw.slice(separator.index + 2).trim();
      if (front && back) add(i + 1, front, front + "\n\n---\n\n" + back, back);
    } else if (hidden.length) {
      let front = raw;
      let back = raw;
      for (const f of [...hidden].reverse()) {
        const [from, to] = [f.from - start, f.to - start];
        const answer = raw.slice(f.open[1] - start, f.close[0] - start);
        front = front.slice(0, from) + BLANK + front.slice(to);
        back = back.slice(0, from) + "<mark>" + answer + "</mark>" + back.slice(to);
      }
      front = front.replace(LINE_MARKER, "").trim();
      back = back.replace(LINE_MARKER, "").trim();
      // Nothing but the answer on this line: the line above asks the question.
      if (!front.split(BLANK).join("").replace(/[\s.,;:!?]/g, "")) {
        if (!previous) continue;
        front = previous + "\n\n" + front;
        back = previous + "\n\n" + back;
      }
      add(i + 1, front, back, hidden.map((f) => raw.slice(f.open[1] - start, f.close[0] - start)).join(" "));
    }
    if (clean) previous = clean;
  }
  return cards;
}
