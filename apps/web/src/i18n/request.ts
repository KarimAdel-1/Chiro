import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import en from "../../messages/en.json";
import {
  DEFAULT_UI_LOCALE,
  isUiLocale,
  UI_LOCALE_COOKIE,
  UI_LOCALES,
  type UiLocale,
} from "./config";

/** The browser's preferred language among ours, from Accept-Language (first visit). */
function fromHeader(accept: string | null): UiLocale | null {
  for (const part of (accept ?? "").split(",")) {
    const tag = part.split(";")[0]?.trim().toLowerCase().slice(0, 2);
    if (tag && (UI_LOCALES as readonly string[]).includes(tag)) return tag as UiLocale;
  }
  return null;
}

type Messages = { [key: string]: string | Messages };

/** English under the chosen language: a key not translated yet shows in English, never as a key. */
function withFallback(base: Messages, over: Messages): Messages {
  const out: Messages = { ...base };
  for (const [k, v] of Object.entries(over))
    out[k] = typeof v === "object" && typeof base[k] === "object" ? withFallback(base[k], v) : v;
  return out;
}

/** next-intl's per-request config: the cookie, else the browser's language, else English. */
export default getRequestConfig(async () => {
  const cookie = (await cookies()).get(UI_LOCALE_COOKIE)?.value;
  const locale: UiLocale = isUiLocale(cookie)
    ? cookie
    : (fromHeader((await headers()).get("accept-language")) ?? DEFAULT_UI_LOCALE);
  return {
    locale,
    messages:
      locale === "en"
        ? en
        : withFallback(en, (await import(`../../messages/${locale}.json`)).default as Messages),
  };
});
