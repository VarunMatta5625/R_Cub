/** Whether the keyboard is in a field or control outside the note's own text, so that note must leave it alone. */
export function typingElsewhere(el: Element | null = document.activeElement): boolean {
  // Controls inside a note (a plot slider, a table cell) count: they are not the note's text.
  const field = el?.closest("input, textarea, select, [contenteditable='true']");
  return !!field && !field.matches(".cm-content");
}
