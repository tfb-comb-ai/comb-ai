"use client";

import { Suspense } from "react";

import { ReportCenterView } from "@/components/report-center/viewer";
import { pt } from "@/lib/portal-text";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-4">{pt.loading()}</p>}>
      <ReportCenterView />
    </Suspense>
  );
}
