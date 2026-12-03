import { useEffect, useMemo, useRef, useState } from "react";
import { jumpTo } from "../editor/registry";
import { api } from "../lib/api";
import type { Flashcard } from "../lib/cards";
import { renderHtml } from "../lib/exportNote";
import { comesBackToday, graded, interval, loadDeck, queue, Rating, type Deck, type Grade } from "../lib/review";
import { useSettings } from "../lib/settings";
import { useApp } from "../store";
import { Overlay } from "./Overlay";

const GRADES: [Grade, string][] = [
  [Rating.Again, "Again"],
  [Rating.Hard, "Hard"],
  [Rating.Good, "Good"],
  [Rating.Easy, "Easy"],
];

/** Which cards a session draws from: everything, one deck, or one note. */
type Scope = "all" | `deck:${string}` | `note:${string}`;

const inScope = (c: Flashcard, s: Scope) =>
  s === "all" || (s.startsWith("deck:") ? c.deck === s.slice(5) || c.deck.startsWith(s.slice(5) + "/") : c.noteId === s.slice(5));

function Markdown({ text }: { text: string }) {
  const [html, setHtml] = useState("");
  useEffect(() => {
    let stale = false;
    // Sanitised by renderHtml, the same path that prints a note.
    void renderHtml(text, "url").then((h) => !stale && setHtml(h));
    return () => {
      stale = true;
    };
  }, [text]);
  return <div className="card-face" dangerouslySetInnerHTML={{ __html: html }} />;
}

function Setup() {
  return (
    <div className="review-empty">
      <h3>No flashcards yet</h3>
      <p>
        Cards come only from notes tagged <code>#flashcards</code>. Use <code>#flashcards/physics</code> to make a deck.
      </p>
      <pre>{"Unit of force :: newton\nEnergy is <?$E = mc^2$?>.\n\n#flashcards/physics"}</pre>
      <p className="muted">
        <code>Question :: Answer</code> makes one card from one line. <code>{"<?text?>"}</code> hides that text and asks you for it.
      </p>
    </div>
  );
}

export function ReviewModal({ noteId }: { noteId?: string }) {
  const newPerDay = useSettings((s) => s.newCardsPerDay);
  const reviewsPerDay = useSettings((s) => s.reviewsPerDay);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [scope, setScope] = useState<Scope>(noteId ? `note:${noteId}` : "all");
  const [pending, setPending] = useState<Flashcard[]>([]);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const close = () => {
    useApp.getState().set({ modal: null });
    void useApp.getState().refresh();
  };

  useEffect(() => {
    root.current?.focus();
    loadDeck().then(setDeck, (e) => useApp.getState().notify("Could not load flashcards: " + e));
  }, []);

  useEffect(() => {
    if (!deck) return;
    setPending(queue(deck, { fresh: newPerDay, reviews: reviewsPerDay }).filter((c) => inScope(c, scope)));
    setShown(false);
  }, [deck, scope, newPerDay, reviewsPerDay]);

  const decks = useMemo(() => [...new Set(deck?.cards.map((c) => c.deck).filter(Boolean))].sort(), [deck]);
  const notes = useMemo(() => [...new Map(deck?.cards.map((c) => [c.noteId, c.noteTitle]))], [deck]);
  const card = pending[0];
  const before = card ? deck?.progress.get(card.key) : undefined;

  const grade = async (g: Grade) => {
    if (!deck || !card || !shown || busy.current) return;
    busy.current = true;
    try {
      const next = graded(card, before, g);
      await api.recordPut("card", card.key, JSON.stringify(next));
      deck.progress.set(card.key, next);
      setPending((p) => (comesBackToday(next) ? [...p.slice(1), p[0]] : p.slice(1)));
      setShown(false);
      setDone((n) => n + 1);
    } catch (e) {
      useApp.getState().notify("Could not save: " + e);
    } finally {
      busy.current = false;
      root.current?.focus();
    }
  };

  const openSource = () => {
    if (!card) return;
    const { noteId: id, line } = card;
    close();
    useApp.getState().openNote(id);
    setTimeout(() => jumpTo(id, line), 250);
  };

  return (
    <Overlay onClose={close}>
      <div
        className="dialog review"
        ref={root}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).tagName === "SELECT") return;
          if ((e.key === " " || e.key === "Enter") && card && !shown) {
            e.preventDefault();
            setShown(true);
          } else if (shown && e.key >= "1" && e.key <= "4") {
            e.preventDefault();
            void grade(GRADES[+e.key - 1][0]);
          }
        }}
      >
        <div className="review-head">
          <select value={scope} onChange={(e) => setScope(e.target.value as Scope)} aria-label="Which cards">
            <option value="all">All cards</option>
            {decks.length > 0 && (
              <optgroup label="Decks">
                {decks.map((d) => (
                  <option key={d} value={`deck:${d}`}>
                    {d}
                  </option>
                ))}
              </optgroup>
            )}
            {notes.length > 0 && (
              <optgroup label="Notes">
                {notes.map(([id, title]) => (
                  <option key={id} value={`note:${id}`}>
                    {title}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <span className="muted">
            {pending.length} to go · {done} done
          </span>
        </div>
        {!deck ? (
          <div className="review-empty muted">Loading…</div>
        ) : !deck.cards.length ? (
          <Setup />
        ) : !card ? (
          <div className="review-empty">
            <h3>{done ? "Done for now" : "Nothing is due"}</h3>
            <p className="muted">
              {deck.cards.filter((c) => inScope(c, scope)).length} cards here. Daily limits: {newPerDay} new, {reviewsPerDay} reviews (change them in Settings).
            </p>
          </div>
        ) : (
          <>
            <div className="card-source muted">
              {card.noteTitle}
              {card.deck && " · " + card.deck}
              {!before && " · new"}
            </div>
            <Markdown text={shown ? card.back : card.front} />
          </>
        )}
        <div className="dialog-actions">
          {card && (
            <button className="btn" onClick={openSource}>
              Open note
            </button>
          )}
          <span className="spacer" />
          {card && !shown && (
            <button className="btn primary" onClick={() => setShown(true)}>
              Show answer (Space)
            </button>
          )}
          {card &&
            shown &&
            GRADES.map(([g, label], i) => (
              <button key={g} className="btn grade" onClick={() => void grade(g)}>
                {label}
                <small>
                  {i + 1} · {interval(before, g)}
                </small>
              </button>
            ))}
          <button className="btn" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </Overlay>
  );
}
