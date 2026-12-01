// Block + sentence boundaries for focus mode.

const ABBREV = /(?:^|\s)(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|approx|no)\.$/i;
const BLOCK_START = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|---+\s*$)/;

const HEADING = /^\s*#{1,6}\s/;

/** Line range [first, last] (0-based, inclusive) of the paragraph-like block around `line`. */
export function blockLines(lines: string[], line: number): [number, number] {
  if (!lines[line]?.trim()) return [line, line];
  let a = line;
  while (a > 0 && lines[a - 1].trim() && !BLOCK_START.test(lines[a]) && !HEADING.test(lines[a - 1])) a--;
  let b = line;
  while (b < lines.length - 1 && lines[b + 1].trim() && !BLOCK_START.test(lines[b + 1]) && !HEADING.test(lines[b])) b++;
  return [a, b];
}

/** [from, to) of the sentence containing `offset` within `text` (one block). */
export function sentenceAt(text: string, offset: number): [number, number] {
  const re = /[^]*?(?:[.!?…]+["'”’)\]]*(?=\s|$)|$)\s*/gy;
  let start = 0;
  let from = 0;
  let to = text.length;
  while (start < text.length) {
    re.lastIndex = start;
    let m = re.exec(text);
    if (!m || !m[0]) break;
    let end = start + m[0].length;
    // merge across abbreviations like "Dr. Smith"
    while (end < text.length && ABBREV.test(text.slice(start, end).trimEnd())) {
      re.lastIndex = end;
      m = re.exec(text);
      if (!m || !m[0]) break;
      end += m[0].length;
    }
    const contentEnd = start + text.slice(start, end).trimEnd().length;
    if (offset <= contentEnd || end >= text.length) {
      from = start;
      to = contentEnd;
      break;
    }
    start = end;
  }
  return [from, Math.max(from, to)];
}
