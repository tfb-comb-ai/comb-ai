"use client";

import { useState } from "react";

import { TableBrowser } from "@/components/connections/table-browser";
import type { ColumnCondition, ConnectionSpec, SelectPlan, SortColumn } from "@/lib/contracts.gen";
import { useConnectionTables, useTableDetail, useTablePreview } from "@/lib/hooks";


export function ConnectionTableBrowser({
  connection,
  onOpenChange,
}: {
  connection: ConnectionSpec | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);

  const [plan, setPlan] = useState<SelectPlan | null>(null);
  const tables = useConnectionTables(connection?.id ?? null);
  const detail = useTableDetail(connection?.id ?? null, picked);
  const preview = useTablePreview(connection?.id ?? null, plan);

  if (!connection) return null;
  return (
    <TableBrowser
      title={connection.name}
      badge={connection.kind}
      subtitle={connection.default_schema ? `schema ${connection.default_schema} · ` : ""}
      tables={tables}
      detail={detail}
      picked={picked}
      onPick={(table) => {
        setPicked(table);
        setPlan({ table });
      }}
      onOpenChange={onOpenChange}
      preview={{
        state: preview,
        run: (filters: ColumnCondition[], orderBy: SortColumn[]) =>
          picked && setPlan({ table: picked, filters, order_by: orderBy }),
      }}
    />
  );
}
