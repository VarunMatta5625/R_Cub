import { useApp } from "../store";
import { api } from "./api";

const pad = (n: number) => String(n).padStart(2, "0");

/** Opens today's note (titled YYYY-MM-DD, tagged #daily), creating it the first time. */
export async function openDailyNote() {
  const d = new Date();
  const title = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const app = useApp.getState();
  const id = await api.findByTitle(title);
  if (id) return app.openNote(id);
  await app.newNote({ body: `${title}\n\n#daily\n\n` });
}
