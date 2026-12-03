import { invoke } from "@tauri-apps/api/core";
import type { Meta } from "./parse";

export interface Summary {
  id: string;
  title: string;
  snippet: string;
  pinned: boolean;
  locked: boolean;
  archived: boolean;
  trashed: boolean;
  hasTodo: boolean;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}
export interface Note extends Summary {
  body: string;
}
export type ViewKind = "notes" | "todo" | "untagged" | "archive" | "trash" | "locked" | "all" | "tag";
export interface Filter {
  view: ViewKind;
  tag?: string;
  query?: string;
  limit?: number;
}
export interface Counts {
  notes: number;
  todo: number;
  untagged: number;
  archive: number;
  trash: number;
  locked: number;
}
export interface Version {
  id: number;
  createdAt: number;
  size: number;
}
export interface TagPair {
  tag: string;
  note_id: string;
}

export const api = {
  list: (filter: Filter) => invoke<Summary[]>("list_notes", { filter }),
  get: (id: string) => invoke<Note>("get_note", { id }),
  /** Notes close in meaning to the search, with the passage that matched. */
  related: (filter: Filter) => invoke<(Summary & { passage: string })[]>("related_notes", { filter }),
  /** [search by meaning is on, notes it has still to read] */
  meaningStatus: () => invoke<[boolean, number]>("meaning_status"),
  meaningSetEnabled: (on: boolean) => invoke<void>("meaning_set_enabled", { on }),
  summary: (id: string) => invoke<Summary>("note_summary", { id }),
  create: (body: string, meta: Meta) => invoke<Note>("create_note", { body, meta }),
  save: (id: string, body: string, meta: Meta, password?: string) =>
    invoke<void>("save_note", { id, body, meta, password: password ?? null }),
  setFlag: (id: string, flag: "pinned" | "archived" | "trashed", value: boolean) =>
    invoke<void>("set_flag", { id, flag, value }),
  remove: (id: string) => invoke<void>("delete_note", { id }),
  emptyTrash: () => invoke<void>("empty_trash"),
  counts: () => invoke<Counts>("counts"),
  tagPairs: () => invoke<TagPair[]>("tag_pairs"),
  lock: (id: string, password: string) => invoke<void>("lock_note", { id, password }),
  unlock: (id: string, password: string) => invoke<string>("unlock_note", { id, password }),
  removeLock: (id: string, password: string, meta: Meta) => invoke<void>("remove_lock", { id, password, meta }),
  backlinks: (id: string, title: string) => invoke<Summary[]>("backlinks", { id, title }),
  findByTitle: (title: string) => invoke<string | null>("find_by_title", { title }),
  suggestTitles: (prefix: string) => invoke<string[]>("suggest_titles", { prefix }),
  versions: (id: string) => invoke<Version[]>("versions", { id }),
  versionBody: (versionId: number) => invoke<string>("version_body", { versionId }),
  bodiesForTag: (tag: string) => invoke<[string, string][]>("bodies_for_tag", { tag }),
  /** `noteId` lets a file added to an unlocked locked note be encrypted from the start. */
  saveAttachment: (dataB64: string, ext: string, noteId?: string) => invoke<string>("save_attachment", { dataB64, ext, noteId: noteId ?? null }),
  /** Drops the keys held for an unlocked note. */
  forgetNote: (id: string) => invoke<void>("forget_note", { id }),
  /** The text of an unlocked note with readable copies in place of its encrypted attachments. */
  revealAttachments: (id: string, text: string) => invoke<string>("reveal_attachments", { id, text }),
  records: (kind: string, prefix = "") => invoke<[string, string][]>("records_get", { kind, prefix }),
  recordPut: (kind: string, key: string, value: string | null) => invoke<void>("record_put", { kind, key, value }),
  annotations: (name: string) => invoke<[string, string][]>("annotations_get", { name }),
  annotationPut: (name: string, id: string, json: string | null) => invoke<void>("annotation_put", { name, id, json }),
  /** Text recognised in an attached image (reads the image now if the background reader has not yet). */
  imageText: (name: string) => invoke<string>("image_text", { name }),
  copyText: (text: string) => invoke<void>("copy_text", { text }),
  templatesGet: () => invoke<string>("templates_get"),
  templatesSet: (json: string) => invoke<void>("templates_set", { json }),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  writeTextFile: (path: string, text: string) => invoke<void>("write_text_file", { path, text }),
  backup: (path: string) => invoke<void>("backup_db", { path }),
  exportAll: (dir: string) => invoke<number>("export_all", { dir }),
};

/** PDFs are large, so their bytes travel raw rather than as base64. */
export const savePdf = (bytes: Uint8Array, noteId: string) => invoke<string>("save_pdf", bytes, { headers: { "x-note": noteId } });
export const importPdf = (path: string, noteId: string) => invoke<string>("import_pdf", { path, noteId });
export const exportAnnotatedPdf = (name: string, path: string) => invoke<void>("export_annotated_pdf", { name, path });

export const attachmentUrl = (name: string) => `att://localhost/${name}`;
