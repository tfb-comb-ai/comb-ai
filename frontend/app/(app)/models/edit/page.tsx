"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { KeepAlive } from "@/components/keep-alive";
import { ModelEditor } from "@/components/semantic-model/model-editor";
import { Skeleton } from "@/components/ui/skeleton";
import { tabKeyFor } from "@/lib/page-tabs";
function EditorRoute() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";

  return (
    <KeepAlive id={tabKeyFor("/models/edit", search.toString())}>
      <ModelEditor key={id} id={id} />
    </KeepAlive>
  );
}
export default function ModelEditPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <EditorRoute />
    </Suspense>
  );
}
