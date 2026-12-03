// Whole-note templates: a few built in, plus the user's own. Their own are records, so they are
// backed up with the database and synced between Macs. Templates hold text only.

import { api } from "./api";

export interface NoteTemplate {
  id: string;
  name: string;
  body: string;
}

const builtin = (name: string, lines: string[]): NoteTemplate => ({ id: "builtin:" + name, name, body: lines.join("\n") + "\n" });

export const BUILTIN_NOTE_TEMPLATES: NoteTemplate[] = [
  builtin("Lecture", ["# {{title}}", "", "{{date}}", "", "## Key ideas", "", "- ", "", "## Notes", "", "", "## Questions", "", "- ", "", "## Summary", ""]),
  builtin("Lab report", [
    "# {{title}}", "", "Date: {{date}}", "", "## Aim", "", "", "## Equipment", "", "- ", "", "## Method", "", "1. ", "", "## Results", "",
    "| Quantity | Value | Uncertainty |", "| -------- | ----- | ----------- |", "|          |       |             |", "",
    "## Analysis", "", "", "## Conclusion", "",
  ]),
  builtin("Meeting", ["# {{title}}", "", "{{date}} {{time}}", "", "## Attendees", "", "- ", "", "## Agenda", "", "1. ", "", "## Decisions", "", "- ", "", "## Actions", "", "- [ ] "]),
];

const pad = (n: number) => String(n).padStart(2, "0");
export const dateText = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const needsTitle = (body: string) => body.includes("{{title}}");

/** Replaces `{{date}}`, `{{time}}` and `{{title}}`; anything else in braces is left alone. */
export function fillTemplate(body: string, title: string, now = new Date()): string {
  const values: Record<string, string> = { date: dateText(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, title };
  return body.replace(/\{\{(date|time|title)\}\}/g, (_m, key: string) => values[key]);
}

/** Pictures and PDFs are left out: a template must not keep a note's files alive or copy them around. */
export const withoutAttachments = (body: string) => body.replace(/!?\[[^\]\n]*\]\(att:[^)\n]*\)/g, "");

export async function userNoteTemplates(): Promise<NoteTemplate[]> {
  const out: NoteTemplate[] = [];
  for (const [id, value] of await api.records("template")) {
    try {
      const t = JSON.parse(value);
      if (typeof t?.name === "string" && typeof t.body === "string") out.push({ id, name: t.name, body: t.body });
    } catch {
      /* an unreadable record is skipped */
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const saveNoteTemplate = (name: string, body: string) =>
  api.recordPut("template", crypto.randomUUID(), JSON.stringify({ name: name.trim(), body: withoutAttachments(body) }));

export const removeNoteTemplate = (id: string) => api.recordPut("template", id, null);
