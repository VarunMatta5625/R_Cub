// Callout boxes: a quote whose first line is `> [!type] Title`. A `-` after the bracket starts it
// folded, a `+` starts it open (both make it foldable).

export const CALLOUT_TYPES = ["note", "tip", "warning", "definition", "theorem", "example"] as const;

/** Matches a callout's first line: [1] quote prefix, [2] type, [3] fold sign, [4] title. */
export const CALLOUT = /^(\s{0,3}>[ \t]?)\[!([A-Za-z][\w-]*)\]([+-]?)(?:[ \t]+(.*))?$/;

export interface Callout {
  type: string;
  /** Style class: unknown types look like a note. */
  style: string;
  fold: "" | "+" | "-";
  /** Offset of the `[!type]` marker within the line, and its length including trailing spaces. */
  markerFrom: number;
  markerTo: number;
  title: string;
}

export const calloutStyle = (type: string) => ((CALLOUT_TYPES as readonly string[]).includes(type) ? type : "note");
export const calloutName = (type: string) => type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();

export function parseCallout(line: string): Callout | null {
  const m = CALLOUT.exec(line);
  if (!m) return null;
  const type = m[2].toLowerCase();
  const title = (m[4] ?? "").trim();
  const markerFrom = m[1].length;
  const markerTo = title ? line.length - m[4].length : line.length;
  return { type, style: calloutStyle(type), fold: m[3] as Callout["fold"], markerFrom, markerTo, title };
}

/** Turns the quotes marked produced from callouts into styled boxes. Exported pages show them open. */
export function calloutHtml(html: string): string {
  return html.replace(/<blockquote>\s*<p>\[!([A-Za-z][\w-]*)\][+-]?[ \t]*(.*?)(<br\s*\/?>\n?|<\/p>)/g, (_m, raw: string, title: string, end: string) => {
    const type = raw.toLowerCase();
    const head = `<blockquote class="callout callout-${calloutStyle(type)}">\n<p class="callout-title">${title || calloutName(type)}</p>`;
    return end.startsWith("<br") ? head + "\n<p>" : head;
  });
}
