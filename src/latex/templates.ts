// The template list: the built-in ones plus the user's own, which live in the database so they travel with backups.

import { api } from "../lib/api";
import { BUILTIN_TEMPLATES, type Template } from "./builtinTemplates";

export type { Template };

/** The user's saved templates; a damaged value reads as an empty list rather than breaking the picker. */
export async function loadUserTemplates(): Promise<Template[]> {
  try {
    const list = JSON.parse(await api.templatesGet());
    return Array.isArray(list) ? list.filter((t): t is Template => typeof t?.id === "string" && typeof t.name === "string" && typeof t.body === "string").map((t) => ({ ...t, group: "Mine", info: String(t.info ?? "") })) : [];
  } catch {
    return [];
  }
}

export async function addUserTemplate(name: string, info: string, body: string): Promise<Template> {
  const mine = await loadUserTemplates();
  const t: Template = { id: "user:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name.trim(), group: "Mine", info, body };
  await api.templatesSet(JSON.stringify([...mine, t]));
  return t;
}

export async function removeUserTemplate(id: string): Promise<void> {
  const mine = await loadUserTemplates();
  await api.templatesSet(JSON.stringify(mine.filter((t) => t.id !== id)));
}

/** Mine first, then the built-in groups in their written order. */
export async function allTemplates(): Promise<Template[]> {
  return [...(await loadUserTemplates()), ...BUILTIN_TEMPLATES];
}

/** Case-insensitive match on name and group; every word must appear. */
export function filterTemplates(list: Template[], query: string): Template[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((t) => words.every((w) => (t.name + " " + t.group).toLowerCase().includes(w)));
}
