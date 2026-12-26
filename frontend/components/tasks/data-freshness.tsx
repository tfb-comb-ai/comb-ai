"use client";







import { useQuery } from "@tanstack/react-query";

import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { DataFreshness } from "@/lib/contracts.gen";
import { freshnessText } from "@/lib/tasks";

export function useDataFreshness(kind: "dataset" | "model", id: string | undefined) {
  const base = kind === "dataset" ? "/dataset-collections" : "/semantic-models";
  return useQuery({
    queryKey: ["data-freshness", kind, id],
    enabled: Boolean(id),
    retry: false,

    refetchInterval: 60_000,
    queryFn: ({ signal }) =>
      api.get<DataFreshness>(`${base}/${encodeURIComponent(id!)}/freshness`, signal),
  });
}

export function DataFreshnessLine({
  kind,
  id,
  className,
}: {
  kind: "dataset" | "model";
  id: string | undefined;
  className?: string;
}) {
  useLocale();
  const { data } = useDataFreshness(kind, id);
  const text = freshnessText(data);
  if (!text) return null;
  return (
    <span
      className={className ?? "text-muted-foreground hidden text-xs whitespace-nowrap md:inline"}
      data-testid="data-freshness"
      title={data?.run_id ? translate("host:m_f47d2f752280", { v0: data.run_id }) : undefined}
    >
      {text}
    </span>
  );
}
