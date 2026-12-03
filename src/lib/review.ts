// Spaced repetition over the cards in the notes. Scheduling is FSRS (ts-fsrs); progress is stored as
// "card" records, which are backed up with the database and synced between Macs.

import { createEmptyCard, fsrs, Rating, type Card, type Grade } from "ts-fsrs";
import { api } from "./api";
import { CARD_TAG, extractCards, type Flashcard } from "./cards";

export { Rating, type Grade };

export interface Progress {
  card: Card;
  /** Flashcard.answerId when last graded. */
  answer: string;
  /** When the card was first studied; limits new cards per day. */
  first: number;
}

export interface Limits {
  /** New cards per day. */
  fresh: number;
  /** Reviews of cards studied before, per day. */
  reviews: number;
}

export interface Deck {
  cards: Flashcard[];
  progress: Map<string, Progress>;
}

const scheduler = fsrs();

const startOfDay = (now: number) => new Date(now).setHours(0, 0, 0, 0);
const endOfDay = (now: number) => new Date(now).setHours(23, 59, 59, 999);

/** Progress of a card whose question was edited is found again through its unchanged answer. */
export function adopt(cards: Flashcard[], progress: Map<string, Progress>): [from: string, to: string][] {
  const present = new Set(cards.map((c) => c.key));
  const moved: [string, string][] = [];
  for (const c of cards) {
    if (progress.has(c.key)) continue;
    const orphan = [...progress].find(([key, p]) => key.startsWith(c.noteId + "/") && !present.has(key) && p.answer === c.answerId);
    if (!orphan) continue;
    progress.set(c.key, orphan[1]);
    progress.delete(orphan[0]);
    moved.push([orphan[0], c.key]);
  }
  return moved;
}

export async function loadDeck(): Promise<Deck> {
  const [notes, records] = await Promise.all([api.bodiesForTag(CARD_TAG), api.records("card")]);
  const cards = notes.flatMap(([id, body]) => extractCards(id, body));
  const progress = new Map<string, Progress>();
  for (const [key, value] of records) {
    try {
      progress.set(key, JSON.parse(value) as Progress);
    } catch {
      /* an unreadable record is treated as a new card */
    }
  }
  for (const [from, to] of adopt(cards, progress)) {
    await api.recordPut("card", to, JSON.stringify(progress.get(to)));
    await api.recordPut("card", from, null);
  }
  return { cards, progress };
}

/** Cards to study now: those due today, oldest first, then new ones, each up to its daily limit. */
export function queue(deck: Deck, limits: Limits, now = Date.now()): Flashcard[] {
  const due: [number, Flashcard][] = [];
  const fresh: Flashcard[] = [];
  for (const c of deck.cards) {
    const p = deck.progress.get(c.key);
    if (!p) fresh.push(c);
    else if (new Date(p.card.due).getTime() <= endOfDay(now)) due.push([new Date(p.card.due).getTime(), c]);
  }
  const today = startOfDay(now);
  const all = [...deck.progress.values()];
  const startedToday = all.filter((p) => p.first >= today).length;
  const reviewedToday = all.filter((p) => p.first < today && new Date(p.card.last_review ?? 0).getTime() >= today).length;
  return [
    ...due.sort((a, b) => a[0] - b[0]).slice(0, Math.max(0, limits.reviews - reviewedToday)).map(([, c]) => c),
    ...fresh.slice(0, Math.max(0, limits.fresh - startedToday)),
  ];
}

export function graded(card: Flashcard, before: Progress | undefined, grade: Grade, now = Date.now()): Progress {
  const next = scheduler.next(before?.card ?? createEmptyCard(new Date(now)), new Date(now), grade).card;
  return { card: next, answer: card.answerId, first: before?.first ?? now };
}

/** "10m", "3d", "2mo": how long until the card would come back for each answer. */
export function interval(before: Progress | undefined, grade: Grade, now = Date.now()): string {
  const next = scheduler.next(before?.card ?? createEmptyCard(new Date(now)), new Date(now), grade).card;
  const minutes = Math.max(1, Math.round((new Date(next.due).getTime() - now) / 60_000));
  if (minutes < 60) return minutes + "m";
  if (minutes < 60 * 24) return Math.round(minutes / 60) + "h";
  const days = Math.round(minutes / 60 / 24);
  return days < 31 ? days + "d" : days < 365 ? Math.round(days / 30) + "mo" : (days / 365).toFixed(1) + "y";
}

/** Still in the short learning steps: show it again before the session ends. */
export const comesBackToday = (p: Progress, now = Date.now()) => new Date(p.card.due).getTime() - now < 20 * 60_000;
