"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
export function FactoryRedirect({ kind }: { kind: "table" | "collection" | "model" }) {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  useEffect(() => router.replace(`/data-factory?kind=${kind}`), [router, kind]);
  return <p className="p-4">{translate("host:m_63661a189743")}</p>;
}
