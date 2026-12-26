"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Waypoints } from "lucide-react";

import { QueryApiTabs, type GeneratedSql } from "@/components/model-access/query-api-tabs";
import { LineagePanel } from "@/components/semantic-model/lineage-panel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { translate } from "@/i18n/runtime";
import { api, ApiError } from "@/lib/api";
import type {
  CompiledQuery,
  NativeQueryRequest,
  SemanticModelLineageSource,
} from "@/lib/contracts.gen";
import { buildLineage } from "@/lib/semantic-lineage";
import { useLastExploreQuery } from "@/lightdash/adapter";


export type DraftInsight = {
  key: string;
  model: Parameters<typeof buildLineage>[0];
  sourceLabel: (cube: string) => string;
  sql: (request: NativeQueryRequest) => Promise<CompiledQuery>;
};






export function ExploreQuerySheet({ draft }: { draft?: DraftInsight }) {
  const last = useLastExploreQuery(!!draft);

  const request = draft && last?.model_id !== draft.model.id ? undefined : last;
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="h-8">
          <Waypoints data-icon="inline-start" />
          {translate("host:m_6bfc90103cb4")}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-4xl">
        <SheetHeader>
          <SheetTitle>{translate("host:m_6bfc90103cb4")}</SheetTitle>
          <SheetDescription>
            {request
              ? translate("host:m_e0be1c4e5d3b", { v0: request.model_id, v1: request.view })
              : translate("host:m_594f0d9a9185")}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
          {open && request ? <Insight request={request} draft={draft} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

const shortName = (member: string) => member.split(".").slice(1).join(".") || member;

function Insight({ request, draft }: { request: NativeQueryRequest; draft?: DraftInsight }) {
  const source = useQuery({
    queryKey: ["semantic-model-lineage", request.model_id],
    queryFn: () =>
      api.get<SemanticModelLineageSource>(
        `/semantic-models/${encodeURIComponent(request.model_id)}/lineage`,
      ),
    retry: false,
    enabled: !draft,
  });
  const compiled = useQuery({
    queryKey: ["explore-query-sql", draft?.key ?? null, request],
    queryFn: () => (draft ? draft.sql(request) : api.post<CompiledQuery>("/query/sql", request)),
    retry: false,
  });
  const lineage = useMemo(() => {
    const q = request.query;
    const members = [
      ...new Set(
        [
          ...(q.measures ?? []),
          ...(q.dimensions ?? []),
          ...(q.timeDimensions ?? []).map((time) => time.dimension),
        ].map(shortName),
      ),
    ];
    if (draft) return buildLineage(draft.model, request.view, members, draft.sourceLabel);
    if (!source.data) return null;
    const { name, native, bindings, sources } = source.data;
    return buildLineage(
      { id: request.model_id, name, native, bindings },
      request.view,
      members,
      (cube) => sources?.[cube] ?? cube,
    );
  }, [source.data, request, draft]);
  const sql: GeneratedSql | undefined = compiled.data
    ? { sql: compiled.data.sql, params: compiled.data.params }
    : compiled.error
      ? { error: compiled.error.message }
      : undefined;

  return (
    <QueryApiTabs
      className="flex-1"
      request={request}
      sql={sql}
      preview={!!draft}
      lineage={
        source.error ? (
          <Alert
            variant={
              source.error instanceof ApiError && source.error.status === 403
                ? "default"
                : "destructive"
            }
          >
            <AlertDescription>
              {source.error instanceof ApiError && source.error.status === 403
                ? translate("host:m_6e990662c7cb")
                : source.error.message}
            </AlertDescription>
          </Alert>
        ) : source.isLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-1.5">
            {draft ? null : (
              <p className="text-muted-foreground text-xs">{translate("host:m_6590efa3e7a9")}</p>
            )}
            <LineagePanel key={`${request.model_id}/${request.view}`} lineage={lineage} />
          </div>
        )
      }
    />
  );
}
