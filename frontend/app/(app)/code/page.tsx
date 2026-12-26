"use client";

import { Suspense } from "react";
import { CodeWorkspace } from "@/components/code/workspace";

export default function Page() {
  return (
    <Suspense>
      <CodeWorkspace />
    </Suspense>
  );
}
