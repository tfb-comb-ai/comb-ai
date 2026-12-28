"use client";
import { Tip } from "@/components/code/draft-bar";
import { t as draftText } from "@/lib/draft-text";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { Square, TableProperties } from "lucide-react";
import { Eye } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import type {
  CollectionColumnValues,
  CollectionJobRecord,
  CollectionPreviewResult,
  ColumnCondition,
  DatasetCollectionDraft,
  DatasetColumn,
  DatasetTableEntry,
} from "@/lib/contracts.gen";
import type { ColumnValues } from "@/components/data-grid/column-menu";
import { PreviewGrid, PreviewPager } from "@/components/datasets/preview-grid";
import { previewTable, previewValues } from "@/lib/code-change";
import { useCancelCollectionBuild, useCollectionJob } from "@/lib/hooks";
import { nextSort, rowsQuery, valuesQuery, withFilter, type GridSort } from "@/lib/preview-grid";
import {
  previewJobAfterCancel,
  previewPageCacheVersion,
  previewPageCount,
  previewDefinitionKey,
} from "@/lib/dataset-collection-form";
import { wideDecimalColumn, type WideChoice } from "@/lib/wide-decimals";
import { WideDecimalChoice } from "@/components/datasets/wide-decimal-choice";

export interface PreviewRequest {
  jobId: string;
  definition: string;

  filters?: string;

  changeId?: string;
  code?: string;
}


export interface SavedForPreview {
  changeId: string;
  draft: DatasetCollectionDraft;
}

export function PreparationPreview({
  spaceId,
  datasetCode,
  autoRun,
  entry,
  dirty,
  definition,
  saving,
  saveForPreview,
  onColumns,
  onResultColumns,
  onJobError,
  onStatus,
  compact,
  remembered,
  onRemember,
  fallback,
  onWideDecimal,
  ref,
}: {
  spaceId: string;




  datasetCode: string;




  autoRun: boolean;
  entry: DatasetTableEntry;
  dirty: boolean;
  definition: string;
  saving: boolean;
  saveForPreview: () => Promise<SavedForPreview | null>;
  onColumns: (columns: DatasetColumn[]) => void;

  onResultColumns?: (columns: DatasetColumn[] | null) => void;
  onJobError: (message: string | null) => void;

  onStatus?: (status: "idle" | "running" | "ok" | "failed") => void;

  compact?: boolean;




  remembered?: PreviewRequest | null;
  onRemember?: (request: PreviewRequest) => void;




  fallback?: (reason: string) => ReactNode;

  onWideDecimal?: (column: string, choice: WideChoice) => void;







  ref?: Ref<{ run: () => void; cancel: () => void; running: boolean }>;
}) {
  const { locale: uiLocale } = useLocale();

  const cancelJob = useCancelCollectionBuild();
  const client = useQueryClient();
  const autoStarted = useRef(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(200);


  const [sort, setSort] = useState<GridSort | null>(null);
  const [filters, setFilters] = useState<ColumnCondition[]>([]);
  const [request, setRequest] = useState<PreviewRequest | null>(remembered ?? null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  const [unreachable, setUnreachable] = useState(false);
  const showFallback = unreachable && !!fallback;
  const job = useCollectionJob(request?.jobId ?? null);
  const running =
    starting ||
    saving ||
    (!!request && job.isPending) ||
    job.data?.status === "queued" ||
    job.data?.status === "running";
  const stale = !!request && request.definition !== definition;
  const firstPage = job.data?.result && "rows" in job.data.result ? job.data.result : null;

  const complete = job.data?.status === "success" && !!firstPage && firstPage.complete !== false;
  const available = Math.max(firstPage?.available_rows ?? 0, firstPage?.rows.length ?? 0);
  const canCancel = !!request && ["queued", "running"].includes(job.data?.status ?? "");


  const embedded = firstPage?.page_size ?? 200;
  const query = rowsQuery(page, pageSize, complete ? sort : null, complete ? filters : []);
  const fetched = page > 1 || pageSize !== embedded || (complete && (!!sort || filters.length > 0));
  const pagination = useQuery({
    queryKey: [
      "collection-preview-page",
      request?.jobId,
      query.toString(),
      previewPageCacheVersion(complete, available, page, pageSize),
    ],
    queryFn: () =>
      api.get<CollectionPreviewResult>(`/dataset-collections/jobs/${request!.jobId}/rows?${query}`),
    enabled: !!request && !!firstPage && fetched && (complete || (page - 1) * pageSize < available),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === request?.jobId &&
      previousQuery?.queryKey[2] === query.toString()
        ? previous
        : undefined,
    retry: false,
  });
  const result = fetched ? pagination.data : firstPage;
  const total = complete ? (firstPage?.total_rows ?? available) : null;

  const matched = result?.matched_rows ?? 0;
  const pages = previewPageCount(
    total,
    matched,
    pageSize,
    complete && filters.length > 0,
    available,
  );
  const paging = fetched && pagination.isFetching;
  async function loadValues(column: string, search: string): Promise<ColumnValues> {
    if (!complete) return { values: [], distinct: 0, truncated: true };


    if (pushdown && request?.changeId && request.code) {
      const data = await previewValues(spaceId, request.changeId, request.code, entry.id, {
        column,
        search,
        limit: 200,
        filters,
        types: columnTypes(),
      });
      return {
        values: data.values ?? [],
        distinct: data.distinct ?? null,
        truncated: !!data.truncated,
      };
    }
    const data = await api.get<CollectionColumnValues>(
      `/dataset-collections/jobs/${request!.jobId}/values?${valuesQuery(column, search)}`,
    );
    return { values: data.values ?? [], distinct: data.distinct ?? 0, truncated: !!data.truncated };
  }
  function applySort(column: string, direction: "asc" | "desc" | null) {
    if (!complete || stale) return;
    setPage(1);
    setSort(direction ? { column, descending: direction === "desc" } : null);
  }


  const direct = entry.source.kind === "sql" && !!entry.source.query_context;
  const pushdown = direct && (!!firstPage?.capped || !!request?.filters);
  function clearAll() {
    setSort(null);
    if (pushdown && request?.filters) return void run([]);
    setFilters([]);
    setPage(1);
  }

  function toggleSort(column: string) {
    if (!complete || stale) return;
    setPage(1);
    setSort((current) => nextSort(current, column));
  }
  function setFilter(column: string, next: ColumnCondition | null) {
    if (!complete || stale) return;
    setPage(1);
    const updated = withFilter(filters, column, next);
    if (pushdown) return void run(updated);
    setFilters(updated);
  }
  function resize(next: number) {


    setPageSize(next);
    setPage(1);
  }
  useEffect(() => {

    if (remembered) autoStarted.current = true;
    if (autoRun && !dirty && !saving && !autoStarted.current) {
      autoStarted.current = true;
      void run();
    }
  }, [autoRun, dirty, saving, remembered]);
  const resultColumns = complete && !stale ? (firstPage?.columns ?? null) : null;
  useEffect(() => onResultColumns?.(resultColumns), [resultColumns, onResultColumns]);
  useEffect(() => {
    if (!stale && job.data?.status === "failed")
      onJobError(job.data.error ?? translate("host:m_9094e63b8f45"));
    else onJobError(null);
  }, [job.data?.status, job.data?.error, stale, onJobError]);


  function columnTypes() {
    return Object.fromEntries((firstPage?.columns ?? []).map((c) => [c.column, c.type] as const));
  }


  async function run(withFilters?: ColumnCondition[]) {
    if (running || cancelJob.isPending) return;
    autoStarted.current = true;
    setStarting(true);
    setPage(1);
    setError("");
    setUnreachable(false);
    if (!withFilters) setSort(null);
    setFilters(withFilters ?? []);
    onJobError(null);
    try {
      const saved = await saveForPreview();
      if (!saved || !saved.draft.tables?.some((t) => t.id === entry.id)) return;
      const queued = await previewTable(
        spaceId,
        saved.changeId,
        datasetCode,
        entry.id,
        withFilters?.length ? { filters: withFilters, types: columnTypes() } : undefined,
      );
      const next = {
        jobId: queued.job_id,
        definition: previewDefinitionKey(saved.draft),
        changeId: saved.changeId,
        code: datasetCode,
        ...(withFilters?.length ? { filters: JSON.stringify(withFilters) } : {}),
      };
      setRequest(next);
      onRemember?.(next);
    } catch (e) {
      setUnreachable(e instanceof ApiError && e.status === 404);
      setError(
        e instanceof ApiError && e.status === 403
          ? translate("common:codeRepo.datasetEditor.previewForbidden")
          : e instanceof Error
            ? e.message
            : translate("host:m_84e202c46329"),
      );
    } finally {
      setStarting(false);
    }
  }

  async function cancel() {
    if (!canCancel || cancelJob.isPending) return;
    try {
      const cancelled = await cancelJob.mutateAsync(request!.jobId);
      client.setQueryData<CollectionJobRecord>(["collection-job", request!.jobId], (previous) =>
        previewJobAfterCancel(previous, cancelled),
      );
      void job.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_84e202c46329"));
    }
  }





  useImperativeHandle(ref, () => ({ run: () => void run(), cancel: () => void cancel(), running }));

  const rerun = useRef(false);
  useEffect(() => {
    if (!rerun.current) return;
    rerun.current = false;
    void run();
  }, [definition]);
  const wideColumn =
    direct && onWideDecimal && !running
      ? wideDecimalColumn(error || job.error?.message || job.data?.error)
      : null;
  const wideCurrent =
    wideColumn && entry.source.kind === "sql"
      ? entry.source.wide_decimals?.[wideColumn]
      : undefined;
  const status = running
    ? "running"
    : stale || !request
      ? "idle"
      : job.data?.status === "failed" || job.data?.status === "cancelled" || error
        ? "failed"
        : complete
          ? "ok"
          : "idle";
  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);

  return (
    <section
      data-slot="workspace-cell"
      data-cell-kind="results"
      aria-label={translate("host:m_fb4d1d8271e5")}
      className="flex min-h-0 flex-1 flex-col gap-1.5"
    >


      {!compact && (
        <div
          data-slot="workspace-panel-header"
          className="flex shrink-0 flex-wrap items-center gap-2 text-xs"
        >
          <span
            className="font-medium"
            title={translate("common:codeRepo.datasetEditor.previewHint")}
          >
            {" "}
            {translate("host:m_fb4d1d8271e5")}{" "}
          </span>
          <Tip label={draftText.previewTip()}>
            <span className="ml-auto inline-flex">
              <Button
                size="sm"
                variant="outline"
                disabled={running || paging}
                onClick={() => void run()}
              >
                {running ? <Spinner /> : <Eye data-icon="inline-start" />}
                {dirty ? translate("host:m_e030eb91343e") : translate("host:m_81d2f160f3e4")}
              </Button>
            </span>
          </Tip>
        </div>
      )}
      {stale && (
        <Alert>
          <AlertDescription> {translate("host:m_1bc371c6bc02")} </AlertDescription>
        </Alert>
      )}
      {(running || paging) && (
        <div className="flex shrink-0 items-center gap-2">
          <p role="status" className="text-muted-foreground text-sm">
            {paging
              ? translate("host:m_55f1160162eb")
              : starting || saving
                ? translate("host:m_740b7b27523b")
                : translate("host:m_c6f6d1f8547a")}
          </p>
          {canCancel && (
            <Button
              size="sm"
              variant="outline"
              disabled={cancelJob.isPending}
              onClick={() => void cancel()}
            >
              {cancelJob.isPending ? <Spinner /> : <Square data-icon="inline-start" />}
              {translate(
                cancelJob.isPending
                  ? "common:datasets.preview.stopping"
                  : "common:datasets.preview.stop",
              )}
            </Button>
          )}
        </div>
      )}
      {job.data?.status === "cancelled" && (
        <Alert>
          <AlertDescription>{translate("common:datasets.preview.cancelled")}</AlertDescription>
        </Alert>
      )}
      {firstPage && !complete && !running && (
        <Alert>
          <AlertDescription>
            {translate("common:datasets.preview.incomplete", { count: available })}
          </AlertDescription>
        </Alert>
      )}
      {!showFallback &&
        (error || job.error || pagination.error || job.data?.status === "failed") && (
          <Alert variant="destructive">

            <AlertDescription className="break-words whitespace-pre-wrap">
              {error || job.error?.message || pagination.error?.message || job.data?.error}
              {pagination.error && (
                <Button size="sm" variant="outline" onClick={() => void pagination.refetch()}>
                  {" "}
                  {translate("host:m_2a19181c23cb")}{" "}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
      {wideColumn && (
        <WideDecimalChoice
          key={wideColumn}
          column={wideColumn}
          current={wideCurrent}
          onApply={(choice) => {
            if (choice === wideCurrent) return void run();
            rerun.current = true;
            onWideDecimal!(wideColumn, choice);
          }}
        />
      )}
      {showFallback ? (
        fallback!(error)
      ) : result ? (

        <div className="animate-in fade-in-0 flex min-h-0 flex-1 flex-col duration-200 motion-reduce:animate-none">
          <PreviewGrid
            result={result}
            page={page}
            pageSize={pageSize}
            sort={sort}
            filters={filters}
            complete={complete}
            stale={stale}
            compact={compact}
            summary={
              !complete
                ? translate("common:datasets.preview.reading", { count: available })
                : request?.filters
                  ?
                    firstPage?.capped
                    ? translate("host:m_07226f18ad18", { v0: available })
                    : translate("host:m_02f8061ffb53", { v0: total })
                  : firstPage?.capped
                    ?
                      translate(
                        filters.length
                          ? "common:datasets.preview.cappedFiltered"
                          : "common:datasets.preview.capped",
                        { count: available, matched },
                      )
                    : filters.length
                      ? translate("host:m_c479c10b2152", { v0: matched, v1: total })
                      : translate("host:m_56c52cc4f354", { v0: total })
            }
            actions={
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2"
                disabled={!complete || stale || running || paging}
                onClick={() => onColumns(result.columns)}
              >
                {" "}
                {translate("host:m_134b7e970535")}{" "}
              </Button>
            }
            loadValues={loadValues}
            onToggleSort={toggleSort}
            onSort={applySort}
            onFilter={setFilter}
            onClearAll={clearAll}
          />
        </div>
      ) : running && !pagination.error ? (

        <div aria-hidden className="flex flex-col gap-2 p-1">
          <Skeleton className="h-7 w-full" />
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <Skeleton key={n} className="h-5" style={{ width: `${92 - n * 6}%` }} />
          ))}
        </div>
      ) : (
        !running &&
        !paging &&
        !pagination.error && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TableProperties />
              </EmptyMedia>
              <EmptyTitle>
                {compact ? translate("host:m_960c5201b188") : translate("host:m_8406d927744a")}
              </EmptyTitle>
              <EmptyDescription>
                {compact
                  ? translate("host:m_863dde835d9e")
                  : translate("common:codeRepo.datasetEditor.previewEmpty")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      )}
      {firstPage && (
        <PreviewPager
          page={page}
          pages={pages}
          pageSize={pageSize}
          complete={complete}
          available={available}
          stale={stale}
          running={running}
          paging={paging}
          onPage={setPage}
          onPageSize={resize}
        />
      )}
    </section>
  );
}
