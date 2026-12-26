"use client";

import { useState } from "react";

import { TableBrowser } from "@/components/connections/table-browser";
import { formatVersionId } from "@/lib/format";
import { useVersionTableDetail, useVersionTables } from "@/lib/hooks";







export function VersionTableBrowser({
  dataset,
  datasetName,
  version,
  onOpenChange,
}: {
  dataset: string | null;
  datasetName: string;
  version: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const tables = useVersionTables(dataset, version);
  const detail = useVersionTableDetail(dataset, version, picked);

  if (!dataset || !version) return null;
  return (
    <TableBrowser
      title={datasetName}
      badge={formatVersionId(version)}
      subtitle="这一版的快照 · "
      tables={tables}
      detail={detail}
      picked={picked}
      onPick={setPicked}
      onOpenChange={onOpenChange}
    />
  );
}
