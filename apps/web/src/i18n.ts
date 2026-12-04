// The language the interface is in (docs/design/languages.md#用哪种): the account's, kept on this device
// to be known as the page loads, or else the system's. The code is written in Chinese, each text its own
// key; another language's translation, from `locales/`, is loaded before any module that writes text
// runs, so that what modules work out as they load is in it too. Changing it loads the page again.

import i18next from "i18next";
import type { Language } from "./api/types/Language";

export type LanguageSetting = Language | "system";

/** Those the interface is written in, each by its name in itself: Chinese, and each with a translation in
 * `locales/`. */
const NAMES: Record<Language, string> = { zh: "简体中文", en: "English" };
export const LANGUAGES = Object.entries(NAMES) as [Language, string][];

const known = (code: string | null): Language | undefined => LANGUAGES.find(([l]) => l === code)?.[0];

const KEY = "nexttodo.language";

const languageSetting = (): LanguageSetting => known(localStorage.getItem(KEY)) ?? "system";

/** Keeps the account's setting on this device, for the page to load in it. */
export function keepLanguage(setting: LanguageSetting) {
  if (setting === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, setting);
}

/** The system's first language where there is a translation into it, any Chinese being Chinese; English
 * elsewhere. */
export const systemLanguage = (): Language => known(new Intl.Locale(navigator.languages[0] ?? navigator.language).language) ?? "en";

export const languageOf = (setting: LanguageSetting): Language => (setting === "system" ? systemLanguage() : setting);

export const language = languageOf(languageSetting());

// Before the translation loads: the browser takes the page to be in the language it says as it loads,
// and offers to translate it from that.
document.documentElement.lang = language === "zh" ? "zh-CN" : language;

const translations = import.meta.glob<Record<string, string>>("./locales/*.json", { import: "default" });
const translation = translations[`./locales/${language}.json`];

await i18next.init({
  lng: language,
  resources: translation ? { [language]: { translation: await translation() } } : {},
  initAsync: false,
  fallbackLng: false,
  keySeparator: false,
  nsSeparator: false,
  returnEmptyString: false,
  interpolation: { escapeValue: false },
});

/** An error whose message is written for the user, in the interface's language: telling them it needs
 * no guess at what the message is. */
export class UserError extends Error {}

/** What goes between two whole sentences, or a sentence and a link after it: nothing in Chinese, a space
 * in the others. */
export const BETWEEN = language === "zh" ? "" : " ";

/** Whole sentences one after another, as the language writes them. */
export const sentences = (parts: string[]) => parts.filter(Boolean).join(BETWEEN);

/** `text` in the interface's language, with `{{name}}` filled in from `values`. */
export const tr = (text: string, values: Record<string, unknown> = {}): string => i18next.t(text, values);
