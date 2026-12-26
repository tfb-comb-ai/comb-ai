"use client";

import { Suspense } from "react";
import { ModelAccess } from "@/components/model-access/model-access";


export default function Page() {
  return (
    <Suspense fallback={null}>
      <ModelAccess />
    </Suspense>
  );
}
