"use client";

import { useLocale, useMessages } from "next-intl";
import { useEffect } from "react";
import { setApiErrorMessages } from "@/lib/api-client";

/** Gives the API client its error messages in the UI language (English keeps the server's). */
export function ApiErrorMessages() {
  const locale = useLocale();
  const messages = useMessages() as { apiErrors?: Record<string, string> };
  useEffect(() => {
    setApiErrorMessages(locale === "en" ? {} : (messages.apiErrors ?? {}));
  }, [locale, messages]);
  return null;
}
