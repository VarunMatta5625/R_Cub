// Picture captions: a line starting `^ ` directly under a picture that has a line to itself.
// `\label{fig:x}` in a caption numbers the figure, and `\ref{fig:x}` shows the number.

import { maskCodeAndLatex, scanLatex, type LatexSpan } from "./ext";
import { isPdfName } from "./pdfEmbed";

/** A line that holds one picture and nothing else. */
const PICTURE = /^\s{0,3}!\[[^\]\n]*\]\(([^)\s]+)[^)\n]*\)\s*$/;
const LABEL = /[ \t]*\\label\{([^{}\n]*)\}/;

export const isPictureLine = (line: string) => {
  const m = PICTURE.exec(line);
  return !!m && !isPdfName(m[1].replace(/^att:/, "").split("#")[0]);
};
export const isCaptionLine = (line: string) => line.startsWith("^ ");

/** Wraps an exported picture and the caption line marked kept beneath it into a figure. */
export const figureHtml = (html: string) =>
  html.replace(/<p>(<img\b[^>]*>)<br\s*\/?>\s*\^ ([\s\S]*?)<\/p>/g, "<figure>$1<figcaption>$2</figcaption></figure>");

export interface Caption {
  /** Start and end of the caption line. */
  from: number;
  to: number;
  /** Where the words start, after `^ `. */
  textFrom: number;
  /** The label and the range to hide, if there is one. */
  label: { name: string; from: number; to: number } | null;
  /** The words, without the label. */
  text: string;
}

export function findCaptions(text: string, spans: LatexSpan[] = scanLatex(text)): Caption[] {
  if (!text.includes("^ ")) return [];
  // Code is blanked so that an example inside a fence is not a caption.
  const masked = maskCodeAndLatex(text, spans).split("\n");
  const lines = text.split("\n");
  const out: Caption[] = [];
  let from = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i > 0 && isCaptionLine(masked[i]) && isPictureLine(masked[i - 1])) {
      const m = LABEL.exec(line);
      out.push({
        from,
        to: from + line.length,
        textFrom: from + 2,
        label: m ? { name: m[1].trim(), from: from + m.index, to: from + m.index + m[0].length } : null,
        text: line.slice(2).replace(LABEL, "").trim(),
      });
    }
    from += line.length + 1;
  }
  return out;
}
