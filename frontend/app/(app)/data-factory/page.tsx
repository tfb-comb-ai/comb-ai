"use client";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { Suspense } from "react";
import { DataFactory } from "@/components/data-factory/workspace";
export default function Page() {
  const { locale: uiLocale } = useLocale();

  return (
    <Suspense fallback={<p className="p-4">{translate("host:m_1ce4a0f554ea")}</p>}>
      <DataFactory />
    </Suspense>
  );
}
