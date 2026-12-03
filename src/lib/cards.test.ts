import { describe, expect, it } from "vitest";
import { extractCards } from "./cards";
import { adopt, graded, queue, Rating, type Progress } from "./review";

const cards = (body: string) => extractCards("n1", body);

describe("which notes and lines make cards", () => {
  it("needs the #flashcards tag, and takes the deck from a sub-tag", () => {
    expect(cards("# A\nQ :: A")).toEqual([]);
    expect(cards("# A\nQ :: A\n#flashcardsx")).toEqual([]);
    expect(cards("# A\nQ :: A\n#flashcards")[0].deck).toBe("");
    expect(cards("# A\nQ :: A\n#flashcards/physics")[0].deck).toBe("physics");
    expect(cards("# A\n`#flashcards`\nQ :: A")).toEqual([]);
  });

  it("reads Q::A lines, without list markers or the tag", () => {
    const [a, b] = cards("# T\n- Capital of France::Paris\n2. Unit of force? :: newton #flashcards");
    expect([a.front, a.line]).toEqual(["Capital of France", 2]);
    expect(a.back).toContain("Paris");
    expect(b.back.endsWith("newton")).toBe(true);
  });

  it("ignores :: in code and LaTeX", () => {
    const body = "#flashcards\n`std::vector` is a list\n```\na::b\n```\n$a::b$\n|||\nc::d\n|||\nUse std::vector :: a growable array";
    // A spaced separator wins over the one inside the C++ name.
    expect(cards(body).map((c) => c.front)).toEqual(["Use std::vector"]);
    expect(cards("#flashcards\nUse `std::vector` :: a growable array")[0].front).toBe("Use `std::vector`");
  });

  it("hides spoilers, math ones too", () => {
    const [c] = cards("#flashcards\nEnergy is <?$E=mc^2$?> in <?joules?>.");
    expect(c.front).toBe("Energy is **[ … ]** in **[ … ]**.");
    expect(c.back).toBe("Energy is <mark>$E=mc^2$</mark> in <mark>joules</mark>.");
  });

  it("a spoiler on its own line takes the line above as the question", () => {
    const [c] = cards("#flashcards\n\nState Newton's second law.\n\n<?$F=ma$?>");
    expect(c.front).toContain("second law");
    expect(c.front).toContain("[ … ]");
    expect(c.back).toContain("<mark>$F=ma$</mark>");
  });

  it("keeps the key when the answer changes, and tells apart repeated questions", () => {
    const a = cards("#flashcards\nQ :: one")[0].key;
    expect(cards("# new heading\n#flashcards\nQ :: two")[0].key).toBe(a);
    const twice = cards("#flashcards\nQ :: one\nQ :: two");
    expect(new Set(twice.map((c) => c.key)).size).toBe(2);
  });
});

const limit = (fresh: number, reviews = 100) => ({ fresh, reviews });

describe("scheduling", () => {
  const body = "#flashcards\na :: 1\nb :: 2\nc :: 3";
  const now = new Date(2026, 11, 3, 10).getTime();

  it("limits new cards per day and brings due ones first", () => {
    const deck = { cards: cards(body), progress: new Map<string, Progress>() };
    expect(queue(deck, limit(2), now).map((c) => c.front)).toEqual(["a", "b"]);
    const [a] = deck.cards;
    deck.progress.set(a.key, graded(a, undefined, Rating.Good, now));
    expect(queue(deck, limit(2), now).map((c) => c.front)).toEqual(["a", "b"]);
    expect(queue(deck, limit(1), now).map((c) => c.front)).toEqual(["a"]);
    const tomorrow = now + 24 * 3600_000;
    expect(queue(deck, limit(0), tomorrow).map((c) => c.front)).toEqual(["a"]);
    expect(queue(deck, limit(0, 0), tomorrow)).toEqual([]);
  });

  it("pushes an easy card past today and survives being stored as JSON", () => {
    const [a] = cards(body);
    const p = JSON.parse(JSON.stringify(graded(a, undefined, Rating.Easy, now))) as Progress;
    const deck = { cards: [a], progress: new Map([[a.key, p]]) };
    expect(queue(deck, limit(5), now)).toEqual([]);
    const later = new Date(p.card.due).getTime() + 1000;
    expect(queue(deck, limit(5), later)).toHaveLength(1);
    expect(new Date(graded(a, p, Rating.Good, later).card.due).getTime()).toBeGreaterThan(later);
  });

  it("finds progress again when only the question was edited", () => {
    const [old] = cards("#flashcards\nCaptial of France :: Paris");
    const [fixed] = cards("#flashcards\nCapital of France :: Paris");
    const progress = new Map([[old.key, graded(old, undefined, Rating.Good, now)]]);
    expect(adopt([fixed], progress)).toEqual([[old.key, fixed.key]]);
    expect(progress.has(fixed.key)).toBe(true);
  });
});
