import type { AbstractIntlMessages } from "next-intl";
import { getRequestConfig } from "next-intl/server";

type ServerCacheEntry = {
  version: string;
  messages: AbstractIntlMessages;
  expiresAt: number;
};

const SERVER_CACHE_TTL_MS = 5 * 60 * 1000;
const serverCache = new Map<string, ServerCacheEntry>();

export function clearServerI18nCache(locale?: string): void {
  if (locale) {
    serverCache.delete(locale);
    return;
  }
  serverCache.clear();
}

function backendBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_BACKEND_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
}

async function fetchBackendMessages(locale: string): Promise<AbstractIntlMessages> {
  const now = Date.now();
  const cached = serverCache.get(locale);
  if (cached && now < cached.expiresAt) {
    return cached.messages;
  }

  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (cached?.version) {
      headers["If-None-Match"] = `"${cached.version}"`;
    }

    const res = await fetch(`${backendBaseUrl()}/api/v1/i18n/${encodeURIComponent(locale)}`, {
      headers,
      next: { revalidate: 300, tags: ["i18n", `i18n-${locale}`] },
      signal: AbortSignal.timeout(2500),
    });

    if (res.status === 304 && cached) {
      serverCache.set(locale, { ...cached, expiresAt: now + SERVER_CACHE_TTL_MS });
      return cached.messages;
    }

    if (res.ok) {
      const data = (await res.json()) as { version?: string; messages?: AbstractIntlMessages };
      if (data?.messages && typeof data.messages === "object") {
        serverCache.set(locale, {
          version: data.version ?? "",
          messages: data.messages,
          expiresAt: now + SERVER_CACHE_TTL_MS,
        });
        return data.messages;
      }
    }
  } catch {
    // Fallback cleanly if backend is unreachable during static build or transient outages.
  }

  return cached?.messages ?? {};
}

export default getRequestConfig(async () => {
  const locale = "en";
  const messages = await fetchBackendMessages(locale);

  return {
    locale,
    messages,
    onError(error) {
      if (process.env.NODE_ENV === "development") {
        console.warn("[i18n]", error.message);
      }
    },
    getMessageFallback({ key }) {
      return key;
    },
  };
});
