"use client";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { Suspense } from "react";
import { LegacyReportRedirect } from "@/components/explorers/legacy-report-redirect";
export default function Page() {
  const { locale: uiLocale } = useLocale();

  return (
    <Suspense fallback={<p className="p-4">{translate("host:m_0800420db265")}</p>}>
      <LegacyReportRedirect />
    </Suspense>
  );
}
