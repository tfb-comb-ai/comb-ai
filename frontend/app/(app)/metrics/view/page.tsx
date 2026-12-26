import { Suspense } from "react";

import { MetricDetail } from "@/components/metric-center/detail";


export default function Page() {
  return (
    <Suspense>
      <MetricDetail />
    </Suspense>
  );
}
