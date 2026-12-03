import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeId = "light" | "paper" | "graphite" | "midnight" | "solarized" | "nord" | "ink";
export const THEMES: { id: ThemeId; name: string; dark: boolean }[] = [
  { id: "light", name: "Light", dark: false },
  { id: "paper", name: "Paper", dark: false },
  { id: "graphite", name: "Graphite", dark: true },
  { id: "midnight", name: "Midnight", dark: true },
  { id: "solarized", name: "Solarized Dark", dark: true },
  { id: "nord", name: "Nord", dark: true },
  { id: "ink", name: "Ink (OLED)", dark: true },
];

export type FontId = "system" | "quattro" | "duo" | "mono" | "serif";
export const FONTS: Record<FontId, { name: string; css: string }> = {
  system: { name: "System", css: '-apple-system, "SF Pro Text", system-ui, sans-serif' },
  quattro: { name: "iA Writer Quattro", css: '"iA Writer Quattro", ui-sans-serif, sans-serif' },
  duo: { name: "iA Writer Duo", css: '"iA Writer Duo", ui-sans-serif, sans-serif' },
  mono: { name: "iA Writer Mono", css: '"iA Writer Mono", ui-monospace, "SF Mono", monospace' },
  serif: { name: "New York", css: 'ui-serif, "New York", Georgia, serif' },
};

export type FocusScope = "sentence" | "paragraph" | "off";

export interface Settings {
  appearance: "auto" | "light" | "dark";
  lightTheme: ThemeId;
  darkTheme: ThemeId;
  font: FontId;
  fontSize: number;
  lineHeight: number;
  width: "narrow" | "medium" | "wide" | "full";
  hideSyntax: boolean;
  spellcheck: boolean;
  // iA Writer-style focus mode
  focusScope: FocusScope;
  typewriter: boolean;
  syntaxHighlight: boolean;
  focusFont: FontId | "same";
  /** Significant figures shown by calculator blocks, and whether to always use powers of ten. */
  calcDigits: number;
  calcScientific: boolean;
  newCardsPerDay: number;
  reviewsPerDay: number;
  sidebarWidth: number;
  listWidth: number;
}

export const useSettings = create<Settings & { set: (patch: Partial<Settings>) => void }>()(
  persist(
    (set) => ({
      appearance: "auto",
      lightTheme: "light",
      darkTheme: "graphite",
      font: "system",
      fontSize: 16,
      lineHeight: 1.6,
      width: "medium",
      hideSyntax: true,
      spellcheck: true,
      focusScope: "sentence",
      typewriter: true,
      syntaxHighlight: false,
      focusFont: "duo",
      calcDigits: 4,
      calcScientific: false,
      newCardsPerDay: 20,
      reviewsPerDay: 200,
      sidebarWidth: 232,
      listWidth: 310,
      set: (patch) => set(patch),
    }),
    { name: "cub-settings" },
  ),
);

export const calcOptions = () => ({ digits: useSettings.getState().calcDigits, scientific: useSettings.getState().calcScientific });

export const dailyLimits = () => ({ fresh: useSettings.getState().newCardsPerDay, reviews: useSettings.getState().reviewsPerDay });

export function resolveTheme(s: Settings, systemDark: boolean): ThemeId {
  const dark = s.appearance === "auto" ? systemDark : s.appearance === "dark";
  return dark ? s.darkTheme : s.lightTheme;
}
