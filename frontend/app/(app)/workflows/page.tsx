"use client";

import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkflowsWorkspace } from "@/components/flow/workflow-library";

export default function WorkflowsPage() {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-40" />}>
      <WorkflowsWorkspace />
    </Suspense>
  );
}
