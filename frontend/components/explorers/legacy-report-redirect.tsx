"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";


export function LegacyReportRedirect() {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  const params = useSearchParams();
  const query = params.toString();
  useEffect(() => {
    router.replace("/reports/library" + (query ? "?" + query : ""));
  }, [router, query]);
  return (
    <p role="status" className="p-4">
      {" "}
      {translate("host:m_0800420db265")}{" "}
    </p>
  );
}
