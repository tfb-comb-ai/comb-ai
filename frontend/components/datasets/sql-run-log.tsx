"use client";
import { UserRef } from "@/components/user-ref";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { formatInstant } from "@/lib/format";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import type { CollectionRunLogEntry } from "@/lib/contracts.gen";

const STATUS = {
  success: {
    icon: CheckCircle2,
    get label() {
      return translate("host:m_053461ce86d2");
    },
    className: "text-emerald-600",
  },
  failed: {
    icon: XCircle,
    get label() {
      return translate("host:m_28384d7afd2e");
    },
    className: "text-destructive",
  },
} as const;

function took(entry: CollectionRunLogEntry): string {
  if (!entry.started_at || !entry.finished_at) return "";
  const ms = new Date(entry.finished_at).getTime() - new Date(entry.started_at).getTime();
  return Number.isFinite(ms) && ms >= 0 ? `${(ms / 1000).toFixed(1)}s` : "";
}








export function SqlRunLog({
  collectionId,
  tableId,
  deployed,
}: {
  collectionId: string;
  tableId: string;

  deployed: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const runs = useQuery({
    queryKey: ["collection-runs", collectionId, tableId],
    queryFn: () =>
      api.get<CollectionRunLogEntry[]>(
        `/dataset-collections/${collectionId}/runs?table_id=${encodeURIComponent(tableId)}`,
      ),
    enabled: deployed,

    staleTime: 0,
    refetchInterval: 3000,
  });

  if (!deployed)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{translate("host:m_c82f6e36a15a")}</EmptyTitle>
          <EmptyDescription>
            {translate("common:codeRepo.datasetEditor.runLogUndeployed")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  if (runs.isLoading) return <Skeleton className="h-32" />;
  if (runs.error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{runs.error.message}</AlertDescription>
      </Alert>
    );
  if (!runs.data?.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{translate("host:m_c82f6e36a15a")}</EmptyTitle>
          <EmptyDescription>{translate("host:m_52c96f1014a0")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <ul className="flex flex-col gap-2">
      {runs.data.map((entry) => {
        const status = STATUS[entry.status as keyof typeof STATUS];
        const Icon = status?.icon ?? CircleDashed;
        return (
          <li key={entry.job_id} className="flex flex-col gap-1 rounded-md border p-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Icon
                className={"size-3.5 shrink-0 " + (status?.className ?? "text-muted-foreground")}
              />
              <span className={status?.className}>{status?.label ?? entry.status}</span>
              <span className="text-muted-foreground">{formatInstant(entry.started_at)}</span>
              {entry.actor_id && <UserRef id={entry.actor_id} className="text-muted-foreground" />}
              {took(entry) && (
                <span className="text-muted-foreground">
                  {translate("host:m_e77e3d58b0dc")} {took(entry)}
                </span>
              )}
              {entry.row_count != null && (
                <span className="text-muted-foreground figure">
                  {entry.row_count} {translate("host:m_4cc7b00050cb")}
                </span>
              )}
            </div>
            {entry.sql ? (
              <pre className="figure bg-muted/50 max-h-24 overflow-auto rounded p-2 text-[11px] whitespace-pre-wrap">
                {entry.sql}
              </pre>
            ) : (
              <span className="text-muted-foreground text-[11px]">
                {" "}
                {translate("host:m_f6a3694a2535")}{" "}
              </span>
            )}
            {entry.error && <p className="text-destructive text-[11px]">{entry.error}</p>}
          </li>
        );
      })}
    </ul>
  );
}
