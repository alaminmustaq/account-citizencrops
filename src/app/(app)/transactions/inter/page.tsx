"use client";

import { useTranslations } from "next-intl";
import { Suspense } from "react";
import { VoucherWorkspace } from "@/components/vouchers/VoucherWorkspace";

export default function InterTransactionsPage() {
  const t = useTranslations("InterOffice");
  return (
    <Suspense>
      <VoucherWorkspace
        kind="inter"
        sources={["inter"]}
        title={t("pageTitle")}
        newLabel={t("pageNewLabel")}
        description={t("pageDescription")}
      />
    </Suspense>
  );
}
