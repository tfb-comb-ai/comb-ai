"use client";

import { Suspense } from "react";
import { DocsView } from "@/components/docs/docs-view";


export default function Page() {
  return (
    <Suspense fallback={null}>
      <DocsView />
    </Suspense>
  );
}
