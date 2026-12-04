// The language the interface is in (docs/design/languages.md): the one set on this device, or else the
// system's. The code is written in Chinese, each text its own key; English comes from `locales/en.json`,
// loaded before any module that writes text runs, so that what modules work out as they load is in it
// too. Changing it loads the page again.

import i18next from "i18next";

export type Language = "zh" | "en";
export type LanguageSetting = Language | "system";

const KEY = "nexttodo.language";

export function languageSetting(): LanguageSetting {
  const kept = localStorage.getItem(KEY);
  return kept === "zh" || kept === "en" ? kept : "system";
}

/** Chinese where the system's first language is, traditional too; English elsewhere. */
const systemLanguage = (): Language => ((navigator.languages[0] ?? navigator.language).toLowerCase().startsWith("zh") ? "zh" : "en");

const setting = languageSetting();
export const language: Language = setting === "system" ? systemLanguage() : setting;

await i18next.init({
  lng: language,
  resources: language === "en" ? { en: { translation: (await import("./locales/en.json")).default } } : {},
  initAsync: false,
  fallbackLng: false,
  keySeparator: false,
  nsSeparator: false,
  returnEmptyString: false,
  interpolation: { escapeValue: false },
});

/** Has the page say its language; and load again in another once another window, the desktop app's panel
 * or widget, say, changes it. */
export function applyLanguage() {
  document.documentElement.lang = language === "en" ? "en" : "zh-CN";
  addEventListener("storage", (e) => e.key === KEY && location.reload());
}

/** An error whose message is written for the user, in the interface's language: telling them it needs
 * no guess at what the message is. */
export class UserError extends Error {}

/** Whole sentences one after another, as the language writes them: Chinese runs them on, English puts a
 * space between. */
export const sentences = (parts: string[]) => parts.filter(Boolean).join(language === "en" ? " " : "");

/** `text` in the interface's language, with `{{name}}` filled in from `values`. */
export const tr = (text: string, values: Record<string, unknown> = {}): string => i18next.t(text, values);

/** Keeps `setting`, then loads the page again in it. */
export function setLanguage(setting: LanguageSetting) {
  if (setting === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, setting);
  location.reload();
}
