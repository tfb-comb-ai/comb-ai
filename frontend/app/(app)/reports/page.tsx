"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

import { ReportCenter } from "@/components/report-center/center";
import { isLegacyLibraryPath, LIBRARY_PATH } from "@/lib/page-tabs";
import { pt } from "@/lib/portal-text";


function Center() {
  const params = useSearchParams();
  const router = useRouter();
  const query = params.toString();
  const legacy = isLegacyLibraryPath("/reports", query);
  useEffect(() => {
    if (legacy) router.replace(`${LIBRARY_PATH}?${query}`);
  }, [legacy, query, router]);
  return legacy ? (
    <p role="status" className="p-4">
      {pt.loading()}
    </p>
  ) : (
    <ReportCenter />
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="p-4">{pt.loading()}</p>}>
      <Center />
    </Suspense>
  );
}
