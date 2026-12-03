import { useEffect, useState } from "react";
import { useApp } from "../store";
import { api, type Summary } from "./api";

/** Wait for a pause in typing: word results are instant, these cost a little more. */
const PAUSE_MS = 300;

/**
 * Notes that say what is being searched for in other words, best first, leaving out those the word
 * search already lists. Each carries its best matching passage as the snippet.
 */
export function useRelated(): Summary[] {
  const view = useApp((s) => s.view);
  const tag = useApp((s) => s.tag);
  const query = useApp((s) => s.query);
  const notes = useApp((s) => s.notes);
  const asked = JSON.stringify([view, tag, query]);
  const [found, setFound] = useState<{ asked: string; hits: Summary[] }>({ asked: "", hits: [] });

  useEffect(() => {
    if (!query.trim()) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .related({ view, tag, query })
        .then((hits) => live && setFound({ asked, hits: hits.map((h) => ({ ...h, snippet: h.passage })) }))
        .catch((e) => console.error("search by meaning:", e));
    }, PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `notes` changes when a note is edited, locked or moved, so the answer is asked again.
  }, [asked, notes]);

  if (!query.trim() || found.asked !== asked) return [];
  const listed = new Set(notes.map((n) => n.id));
  return found.hits.filter((n) => !listed.has(n.id));
}
