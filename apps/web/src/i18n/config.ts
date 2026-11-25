/**
 * Website languages (the owner, 26 Nov 2026): the app's screens in English, Spanish, French,
 * Arabic and German. The chosen language lives in a cookie, so URLs don't change; Arabic lays
 * the app out right to left. The marketing site stays English.
 */
export const UI_LOCALES = ["en", "es", "fr", "ar", "de"] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const DEFAULT_UI_LOCALE: UiLocale = "en";
export const UI_LOCALE_COOKIE = "kiviro_locale";

/** Each language's own name, for the switcher. */
export const UI_LOCALE_NAMES: Record<UiLocale, string> = {
  en: "English",
  es: "Español",
  fr: "Français",
  ar: "العربية",
  de: "Deutsch",
};

export const isUiLocale = (v: unknown): v is UiLocale =>
  typeof v === "string" && (UI_LOCALES as readonly string[]).includes(v);

export const uiDir = (l: UiLocale) => (l === "ar" ? "rtl" : "ltr");
