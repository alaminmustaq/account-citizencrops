"use server";

import { revalidateTag } from "next/cache";
import { clearServerI18nCache } from "./request";

export async function clearNextI18nCacheAction(locale?: string): Promise<void> {
  clearServerI18nCache(locale);
  revalidateTag("i18n");
  if (locale) {
    revalidateTag(`i18n-${locale}`);
  }
}
