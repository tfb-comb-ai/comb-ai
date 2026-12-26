"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { KeepAlive } from "@/components/keep-alive";
import { PreparationWorkspace } from "@/components/datasets/preparation-workspace";
import { Skeleton } from "@/components/ui/skeleton";
import { tabKeyFor } from "@/lib/page-tabs";

function EditorRoute() {
  const { locale: uiLocale } = useLocale();

  const params = useSearchParams();
  const id = params.get("id");

  return id ? (
    <KeepAlive id={tabKeyFor("/admin/collections/edit", params.toString())}>
      <PreparationWorkspace key={id} id={id} />
    </KeepAlive>
  ) : (
    <p className="p-6 text-sm">
      {" "}
      {translate("host:m_1c0b6db36eab")}{" "}
      <Link href="/data-factory" className="underline">
        {" "}
        {translate("host:m_003b36962a8a")}{" "}
      </Link>
    </p>
  );
}

export default function DatasetCollectionEditPage() {
  const { locale: uiLocale } = useLocale();

  return (
    <Suspense fallback={<Skeleton className="m-4 h-[60vh]" />}>
      <EditorRoute />
    </Suspense>
  );
}
