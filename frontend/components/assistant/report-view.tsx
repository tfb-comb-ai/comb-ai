"use client";

import { useCallback, useMemo, useState, type ComponentProps, type MutableRefObject } from "react";

import { MessageResponse } from "@/components/ai-elements/message";
import { useAssistantIndex } from "@/components/assistant/assistant-context";
import { AssistantCode } from "@/components/assistant/code-block";
import { ModelGoneNotice } from "@/components/assistant/model-gone-notice";
import { QueryTableCard } from "@/components/assistant/query-table-card";
import { useLocale } from "@/i18n/provider";
import type { TableData } from "@/lib/assistant/export";
import { parseChartBlock, parseTableBlock, splitReport } from "@/lib/assistant/report";
import { t } from "@/lib/assistant/text";
import {
  LightdashInlineChart,
  type InlineChartHandle,
  type InlineChartState,
} from "@/lightdash/adapter";



export type ReportRegistry = {
  charts: Map<number, () => Promise<Blob>>;
  tables: Map<number, TableData>;
  models: Map<number, string>;
  fetchedAt: Date | null;
};
export const newRegistry = (): ReportRegistry => ({
  charts: new Map(),
  tables: new Map(),
  models: new Map(),
  fetchedAt: null,
});


type RedoProps = { title: string; sendText?: (text: string) => boolean };

const COMPONENTS: ComponentProps<typeof MessageResponse>["components"] = {
  code: AssistantCode,
  img: ({ alt }) => <span className="text-muted-foreground">[{alt || t.image()}]</span>,
};

const Notice = ({ children }: { children: string }) => (
  <div role="note" className="text-muted-foreground rounded-md border border-dashed p-3 text-sm">
    {children}
  </div>
);

type BlockProps = {
  body: string;
  index: number;
  registry?: MutableRefObject<ReportRegistry>;
  onFetched: () => void;
} & RedoProps;


function ReportChart({
  body,
  index: blockIndex,
  registry,
  onFetched,
  title,
  sendText,
}: BlockProps) {
  const index = useAssistantIndex();
  const parsed = useMemo(() => parseChartBlock(body), [body]);
  const [failure, setFailure] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  if (!parsed.ok) return <Notice>{t.chartBlockInvalid(parsed.error)}</Notice>;
  const request = index.queries.get(parsed.value.queryId);
  if (!request) return <Notice>{t.blockQueryMissing()}</Notice>;
  return (
    <figure className="min-w-0 rounded-md border p-2" data-slot="report-chart">
      <LightdashInlineChart
        request={request}
        chart={parsed.value.chart}
        onState={(state: InlineChartState, message, detail) => {
          if (state === "ready") onFetched();
          setGone(state === "error" && Boolean(detail?.gone));
          setFailure(
            state === "error"
              ? detail?.forbidden
                ? t.noPermission()
                : t.chartFailed(message ?? "")
              : state === "empty"
                ? t.chartEmpty()
                : null,
          );
        }}
        chartRef={(handle: InlineChartHandle | null) => {
          if (!registry) return;
          if (handle) registry.current.charts.set(blockIndex, () => handle.toPng());
          else registry.current.charts.delete(blockIndex);
        }}
      />
      {gone ? (
        <div role="alert" className="text-muted-foreground p-3 text-sm">
          <ModelGoneNotice title={title} used={[request]} sendText={sendText} />
        </div>
      ) : failure ? (
        <p role="alert" className="text-muted-foreground p-3 text-sm">
          {failure}
        </p>
      ) : null}
    </figure>
  );
}

function ReportTable({
  body,
  index: blockIndex,
  registry,
  onFetched,
  title,
  sendText,
}: BlockProps) {
  const index = useAssistantIndex();
  const parsed = useMemo(() => parseTableBlock(body), [body]);
  if (!parsed.ok) return <Notice>{t.tableBlockInvalid(parsed.error)}</Notice>;
  const request = index.queries.get(parsed.value.queryId);
  if (!request) return <Notice>{t.blockQueryMissing()}</Notice>;
  return (
    <QueryTableCard
      queryId={parsed.value.queryId}
      request={request}
      columns={parsed.value.columns}
      limit={parsed.value.limit}
      title={title}
      sendText={sendText}
      onLoaded={(table) => {
        registry?.current.tables.set(blockIndex, table);
        registry?.current.models.set(blockIndex, request.model_id);
        onFetched();
      }}
    />
  );
}





export function ReportView({
  content,
  registry,
  title,
  sendText,
}: {
  content: string;
  registry?: MutableRefObject<ReportRegistry>;
} & RedoProps) {
  const { locale: uiLocale } = useLocale();
  const segments = useMemo(() => splitReport(content), [content]);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);
  const onFetched = useCallback(() => {
    const now = new Date();
    if (registry) registry.current.fetchedAt = now;
    setFetchedAt(now);
  }, [registry]);

  if (!segments.length) return <Notice>{t.nothingYet()}</Notice>;
  return (
    <article className="space-y-3 text-sm" data-slot="report-view">
      {fetchedAt ? (
        <p className="text-muted-foreground text-xs" data-slot="report-data-as-of">
          {t.dataAsOf(fetchedAt.toLocaleString(uiLocale))}
        </p>
      ) : null}
      {segments.map((segment, i) =>
        segment.kind === "markdown" ? (
          <MessageResponse key={i} components={COMPONENTS}>
            {segment.text}
          </MessageResponse>
        ) : segment.kind === "chart" ? (
          <ReportChart
            key={i}
            body={segment.body}
            index={segment.index}
            registry={registry}
            onFetched={onFetched}
            title={title}
            sendText={sendText}
          />
        ) : (
          <ReportTable
            key={i}
            body={segment.body}
            index={segment.index}
            registry={registry}
            onFetched={onFetched}
            title={title}
            sendText={sendText}
          />
        ),
      )}
    </article>
  );
}
