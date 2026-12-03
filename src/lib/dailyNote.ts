import { useApp } from "../store";
import { api } from "./api";
import { dateText } from "./noteTemplates";

/** Opens today's note (titled YYYY-MM-DD, tagged #daily), creating it the first time. */
export async function openDailyNote() {
  const title = dateText(new Date());
  const app = useApp.getState();
  const id = await api.findByTitle(title);
  if (id) return app.openNote(id);
  await app.newNote({ body: `${title}\n\n#daily\n\n` });
}
