// Adding PDFs to notes and getting annotated copies out.

import { open, save } from "@tauri-apps/plugin-dialog";
import { insertInto } from "../editor/registry";
import { useApp } from "../store";
import { exportAnnotatedPdf, importPdf } from "./api";
import { pdfTitle, pdfUrl } from "./pdfEmbed";

/** A new PDF shows its first page; "Pages…" on it picks others. */
export const pdfMarkdown = (file: string, name: string) => `![${pdfTitle(file)}](${pdfUrl({ name, pages: [1] })})`;

export async function attachPdf(noteId: string) {
  const path = await open({ title: "Attach a PDF", filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (typeof path !== "string") return;
  const name = await importPdf(path, noteId);
  if (!insertInto(noteId, pdfMarkdown(path.split("/").pop() ?? "PDF", name))) useApp.getState().notify("Open an editable note first");
}

export async function exportAnnotated(name: string, title: string) {
  const path = await save({ defaultPath: pdfTitle(title) + " (annotated).pdf", filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (!path) return;
  try {
    await exportAnnotatedPdf(name, path);
    useApp.getState().notify("Saved an annotated copy");
  } catch (e) {
    useApp.getState().notify("Could not export: " + e);
  }
}
