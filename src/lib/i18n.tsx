"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { NextIntlClientProvider, useLocale, useMessages, type AbstractIntlMessages } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";

export type CachedI18n = {
  locale: string;
  version: string;
  messages: AbstractIntlMessages;
  cachedAt: number;
};

const STORAGE_PREFIX = "acct_i18n_";
const CLIENT_STALE_MS = 5 * 60 * 1000;

export function clearClientI18nCache(locale?: string): void {
  if (typeof window === "undefined") return;
  try {
    if (locale) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${locale}`);
      return;
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // Ignore storage errors
  }
}

export function writeClientI18nCache(entry: CachedI18n): void {
  writeStorage(entry);
}

function readStorage(locale: string): CachedI18n | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${locale}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedI18n;
    if (parsed && typeof parsed.messages === "object" && parsed.messages !== null) {
      return parsed;
    }
  } catch {
    // Ignore invalid localStorage payload
  }
  return null;
}

function writeStorage(entry: CachedI18n): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${entry.locale}`, JSON.stringify(entry));
  } catch {
    // Ignore quota errors
  }
}

export function ClientI18nProvider({ children }: { children: ReactNode }) {
  const locale = useLocale() || "en";
  const serverMessages = useMessages();
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<AbstractIntlMessages>(serverMessages);

  // Hydrate immediately from browser localStorage cache after mount to preserve clean SSR hydration.
  useEffect(() => {
    const cached = readStorage(locale);
    if (cached && Object.keys(cached.messages).length > 0) {
      setMessages(cached.messages);
    } else if (Object.keys(serverMessages).length > 0) {
      setMessages(serverMessages);
    }
  }, [locale, serverMessages]);

  const query = useQuery({
    queryKey: ["i18n", locale],
    staleTime: CLIENT_STALE_MS,
    gcTime: 30 * 60 * 1000,
    queryFn: async () => {
      const local = readStorage(locale);
      const headers: Record<string, string> = { Accept: "application/json" };
      if (local?.version) {
        headers["If-None-Match"] = `"${local.version}"`;
      }

      const res = await fetch(`/api/v1/i18n/${encodeURIComponent(locale)}`, {
        headers,
        credentials: "include",
        cache: local ? "no-cache" : "no-store",
      });

      if (res.status === 304 && local) {
        const refreshed: CachedI18n = { ...local, cachedAt: Date.now() };
        writeStorage(refreshed);
        return refreshed;
      }

      if (!res.ok) {
        throw new Error(`Failed to load localization (${res.status})`);
      }

      const data = (await res.json()) as { locale?: string; version?: string; messages?: AbstractIntlMessages };
      const entry: CachedI18n = {
        locale: data.locale ?? locale,
        version: data.version ?? "",
        messages: data.messages ?? {},
        cachedAt: Date.now(),
      };
      writeStorage(entry);
      return entry;
    },
  });

  useEffect(() => {
    if (query.data?.messages && Object.keys(query.data.messages).length > 0) {
      setMessages(query.data.messages);
    }
  }, [query.data]);

  // Keep React Query cache synced if writeClientI18nCache or server revalidation happens
  useEffect(() => {
    if (!query.data && Object.keys(serverMessages).length > 0) {
      const cached = readStorage(locale);
      if (!cached) {
        queryClient.setQueryData<CachedI18n>(["i18n", locale], {
          locale,
          version: "",
          messages: serverMessages,
          cachedAt: Date.now(),
        });
      }
    }
  }, [locale, serverMessages, query.data, queryClient]);

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      onError={(error) => {
        if (process.env.NODE_ENV === "development") {
          console.warn("[i18n]", error.message);
        }
      }}
      getMessageFallback={({ key }) => key}
    >
      {children}
    </NextIntlClientProvider>
  );
}
