import { Suspense } from "react";

import { MetricCodeEditor } from "@/components/metric-center/code-editor";

export default function Page() {
  return (
    <Suspense>
      <MetricCodeEditor />
    </Suspense>
  );
}
