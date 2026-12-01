import { open } from "@tauri-apps/plugin-dialog";
import { useApp } from "../store";
import { api } from "./api";
import { analyze } from "./parse";

/** Asks for .md/.txt files and creates one note per file. */
export async function importMarkdown(): Promise<void> {
  const paths = await open({ multiple: true, filters: [{ name: "Markdown / text", extensions: ["md", "markdown", "txt"] }] });
  if (!paths) return;
  let n = 0;
  for (const p of paths) {
    const text = await api.readTextFile(p);
    await api.create(text, analyze(text));
    n++;
  }
  const app = useApp.getState();
  await app.refresh();
  app.notify(`Imported ${n} note${n === 1 ? "" : "s"}`);
}
