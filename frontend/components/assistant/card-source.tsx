"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ExternalLink, X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { toast } from "sonner";

import { CodeView } from "@/components/assistant/blocks/code-view";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import {
  describeRequest,
  stableKey,
  type CardQueryEntry,
  type Field,
  type RequestDescription,
} from "@/lib/assistant/card-queries";
import { sourcesOf } from "@/lib/assistant/card-sources";
import { usePublishedForExamples } from "@/lib/assistant/options";
import { pe } from "@/lib/assistant/page-edit-text";
import { t } from "@/lib/assistant/text";
import type {
  CompiledQuery,
  NativeQueryRequest,
  SemanticModelLineageSource,
} from "@/lib/contracts.gen";
import { useOpenInExplorer } from "@/lightdash/adapter";

const fieldText = ({ name, label }: Field) => (label === name ? name : `${label}（${name}）`);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 text-xs">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 space-y-0.5 break-words">{children}</dd>
    </div>
  );
}


function WhatItQueries({
  described,
  rows,
}: {
  described: RequestDescription;

  rows?: number;
}) {
  return (
    <dl className="space-y-1.5" data-slot="card-source-what">
      <Row label={t.semanticModel()}>
        <div>{described.model}</div>
      </Row>
      <Row label={t.viewLabel()}>
        <div>{described.view}</div>
      </Row>
      {described.measures.length ? (
        <Row label={t.measuresLabel()}>
          {described.measures.map((field) => (
            <div key={field.name}>{fieldText(field)}</div>
          ))}
        </Row>
      ) : null}
      {described.dimensions.length ? (
        <Row label={t.dimensionsLabel()}>
          {described.dimensions.map((field) => (
            <div key={field.name}>{fieldText(field)}</div>
          ))}
        </Row>
      ) : null}
      {described.time.length ? (
        <Row label={t.timeLabel()}>
          {described.time.map((item, index) => (
            <div key={index}>
              {fieldText(item.field)}
              {item.granularity ? ` · ${item.granularity}` : ""}
              {item.range
                ? ` · ${Array.isArray(item.range) ? t.rangeFromTo(item.range[0] ?? "", item.range[1] ?? "") : item.range}`
                : ""}
            </div>
          ))}
        </Row>
      ) : null}
      {described.filters.length ? (
        <Row label={t.filtersLabel()}>
          {described.filters.map((item, index) => (
            <div key={index}>
              {fieldText(item.field)} <span className="font-mono">{item.operator}</span>
              {item.values.length ? ` ${item.values.join(", ")}` : ""}
              {item.group ? <span className="text-muted-foreground"> · {item.group}</span> : null}
            </div>
          ))}
        </Row>
      ) : null}
      {described.order.length ? (
        <Row label={t.orderLabel()}>
          {described.order.map((item) => (
            <div key={item.field.name}>
              {fieldText(item.field)} <span className="font-mono">{item.direction}</span>
            </div>
          ))}
        </Row>
      ) : null}
      {described.limit !== undefined ? (
        <Row label={t.rowLimitLabel()}>
          <div>{described.limit}</div>
        </Row>
      ) : null}
      {rows !== undefined ? (
        <Row label={pe.rowsReturned()}>
          <div data-slot="card-source-rows">{rows}</div>
        </Row>
      ) : null}
    </dl>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h4 className="text-muted-foreground text-xs font-medium">{children}</h4>
);


function RequestSection({
  entry,
  index,
  latest,
  title,
  total,
}: {
  entry: CardQueryEntry;
  index: number;
  latest: boolean;
  title: string;
  total: number;
}) {
  const { request } = entry;
  const models = usePublishedForExamples(true);
  const model = models.data?.find((item) => item.id === request.model_id);

  const noAccess = models.isSuccess && !model;
  const described = useMemo(() => describeRequest(request, model), [request, model]);

  const lineage = useQuery({
    queryKey: ["semantic-model-lineage", request.model_id],
    queryFn: () =>
      api.get<SemanticModelLineageSource>(
        `/semantic-models/${encodeURIComponent(request.model_id)}/lineage`,
      ),
    retry: false,
    enabled: !noAccess,
  });
  const compiled = useQuery({
    queryKey: ["card-source-sql", entry.key],

    queryFn: () => api.post<CompiledQuery>("/query/sql", request),
    retry: false,
    enabled: !noAccess,
  });
  const sources = useMemo(
    () => (lineage.data ? sourcesOf(lineage.data, request, described) : []),
    [lineage.data, request, described],
  );
  const forbidden = lineage.error instanceof ApiError && lineage.error.status === 403;



  const openInExplorer = useOpenInExplorer();
  const canOpen = !request.overlay && !request.post;
  const open = async () => {
    try {
      const { dropped } = await openInExplorer(request, { type: "table", title });
      if (dropped > 0) toast.warning(t.filtersDropped(dropped));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <section
      className="space-y-2 border-b px-3 py-3 last:border-b-0"
      data-slot="card-source-request"
    >
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">
          {total > 1 ? t.cardQueryN(index) : t.cardWhatItQueries()}
        </h3>
        {latest && total > 1 ? <Badge variant="secondary">{t.cardQueryLatest()}</Badge> : null}
        {canOpen && !noAccess ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto h-7 px-2 text-xs"
            data-action="open-in-explore"
            onClick={() => void open()}
          >
            <ExternalLink data-icon="inline-start" />
            {t.openInExplore()}
          </Button>
        ) : null}
      </div>
      {entry.error ? (
        <Alert variant="destructive">
          <AlertDescription>{t.cardQueryFailed(entry.error)}</AlertDescription>
        </Alert>
      ) : null}
      {total > 1 ? <Heading>{t.cardWhatItQueries()}</Heading> : null}
      <WhatItQueries
        described={described}
        rows={Array.isArray(entry.result?.data) ? entry.result.data.length : undefined}
      />
      <Collapsible>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="group text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs"
            data-action="card-source-json"
          >
            <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />
            {pe.requestJson()}
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-1" data-slot="card-source-json">
          <CodeView lang="json" code={JSON.stringify(request, null, 2)} incomplete={false} bare />
        </CollapsibleContent>
      </Collapsible>
      {noAccess ? (
        <Alert>
          <AlertDescription data-slot="card-source-no-access">{t.noModelAccess()}</AlertDescription>
        </Alert>
      ) : (
        <>
          {lineage.isPending ? <Skeleton className="h-8 w-full" /> : null}
          {forbidden ? (
            <p className="text-muted-foreground text-xs">{t.noLineageAccess()}</p>
          ) : lineage.isError ? (
            <p className="text-muted-foreground text-xs">{lineage.error.message}</p>
          ) : sources.length ? (

            <div className="space-y-1" data-slot="card-source-from">
              <Heading>{t.cardWhereFrom()}</Heading>
              <ul className="space-y-0.5 text-xs">
                {sources.map((row) => (
                  <li key={`${row.source}>${row.table}`} className="break-words">
                    {row.source} <span className="text-muted-foreground">→ {row.table}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="space-y-1" data-slot="card-source-sql">
            <Heading>SQL</Heading>
            {compiled.isPending ? (
              <Skeleton className="h-24 w-full" />
            ) : compiled.isError ? (
              <Alert variant="destructive">
                <AlertDescription>{compiled.error.message}</AlertDescription>
              </Alert>
            ) : (
              <>
                <CodeView lang="sql" code={compiled.data.sql} incomplete={false} bare />
                {compiled.data.params.length ? (
                  <p className="text-muted-foreground font-mono text-xs break-all">
                    {t.paramsLabel()}: {JSON.stringify(compiled.data.params)}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}






export function CardSource({
  card,
  entries,
  declared,
  onClose,
}: {
  card: { id: string; title: string };
  entries: CardQueryEntry[];

  declared?: NativeQueryRequest | null;
  onClose: () => void;
}) {
  return (
    <aside
      className="flex min-h-0 w-96 max-w-[60%] shrink-0 flex-col border-l"
      aria-label={t.cardSource()}
      data-slot="card-source"
      data-card={card.id}
    >
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">{t.cardSource()}</h3>
          <p className="text-muted-foreground truncate text-xs" data-slot="card-source-title">
            {card.title}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t.close()}
          title={t.close()}
          data-action="close-source"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        <CardSourceEntries card={card} entries={entries} declared={declared} />
      </div>
    </aside>
  );
}


export function CardSourceEntries({
  card,
  entries,
  declared,
}: {
  card: { id: string; title: string };
  entries: CardQueryEntry[];

  declared?: NativeQueryRequest | null;
}) {

  const shown = [...entries].reverse();
  if (!shown.length && declared)
    return (
      <div data-slot="card-source-declared">
        <p className="text-muted-foreground px-3 pt-2 text-xs">{pe.declaredQuery()}</p>
        <RequestSection
          entry={{ key: stableKey(declared), request: declared }}
          index={1}
          latest
          total={1}
          title={card.title}
        />
      </div>
    );
  if (!shown.length)
    return (
      <p className="text-muted-foreground p-3 text-sm" data-slot="card-source-empty">
        {t.cardNoQuery()}
      </p>
    );
  return (
    <>
      <p className="text-muted-foreground px-3 pt-2 text-xs">{t.cardSourceNote()}</p>
      {shown.map((entry, index) => (
        <RequestSection
          key={entry.key}
          entry={entry}
          index={shown.length - index}
          latest={index === 0}
          total={shown.length}
          title={card.title}
        />
      ))}
    </>
  );
}
