"use client";

import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { CARD, CARD_QUIET, CARD_WAITING } from "@/components/assistant/card-shell";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ModelGoneNotice } from "@/components/assistant/model-gone-notice";
import { ResultTable } from "@/components/result-table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { ApiError, api } from "@/lib/api";
import { joinUnmatched, nativeToQueryResult, percentColumns } from "@/lib/assistant/native-table";
import { sortQueryRows } from "@/lib/assistant/query-table";
import { t } from "@/lib/assistant/text";
import type { TableData } from "@/lib/assistant/export";
import type { NativeQueryResult } from "@/lib/contracts.gen";
import { isModelGone } from "@/lib/model-gone";

const SHOWN_ROWS = 50;
const PAGE_SIZE = 25;
type Sort = { column: string; direction: "asc" | "desc" };








export function QueryTableCard({
  queryId,
  request,
  columns,
  limit,
  onLoaded,
  title,
  sendText,
}: {
  queryId: string;
  request: unknown;

  columns?: string[];
  limit?: number;

  onLoaded?: (table: TableData) => void;

  title?: string;

  sendText?: (text: string) => boolean;
}) {
  const { locale: uiLocale } = useLocale();
  const [sort, setSort] = useState<Sort | null>(null);
  const [page, setPage] = useState(0);
  const query = useQuery({

    queryKey: ["assistant", "query", queryId, JSON.stringify(request)],
    queryFn: ({ signal }) => api.post<NativeQueryResult>("/query", request, signal),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const table = useMemo(() => {
    if (!query.data) return null;
    const full = nativeToQueryResult(query.data, request);
    const keep = columns
      ? full.columns.map((c, i) => (columns.includes(c.name) ? i : -1)).filter((i) => i >= 0)
      : full.columns.map((_, i) => i);
    const cap = limit ?? SHOWN_ROWS;
    const shown = {
      ...full,
      columns: keep.map((i) => full.columns[i]!),
      rows: full.rows.slice(0, cap).map((row) => keep.map((i) => row[i])),
    };
    const data: TableData = {
      columns: shown.columns.map((c) => ({ id: c.name, label: c.label ?? c.name })),
      rows: shown.rows.map((row) =>
        Object.fromEntries(
          shown.columns.map((c, i) => [c.name, row[i] == null ? "" : String(row[i])]),
        ),
      ),
    };
    return {
      full,
      shown,
      cap,
      data,
      percents: percentColumns(query.data, request),
      unmatched: joinUnmatched(query.data),
    };
  }, [query.data, request, columns, limit]);

  useEffect(() => {
    setSort(null);
    setPage(0);
  }, [queryId, request, columns, limit]);

  const sortedRows = useMemo(() => {
    if (!table) return [];
    if (!sort) return table.shown.rows;
    const columnIndex = table.shown.columns.findIndex((column) => column.name === sort.column);
    if (columnIndex < 0) return table.shown.rows;
    const type = table.shown.columns[columnIndex]?.type ?? "string";
    return sortQueryRows(table.shown.rows, columnIndex, type, uiLocale, sort.direction);
  }, [table, sort, uiLocale]);

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  useEffect(() => {
    setPage((current) => Math.min(current, pageCount - 1));
  }, [pageCount]);
  const pageRows = sortedRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  useEffect(() => {
    if (table) onLoaded?.(table.data);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);

  if (query.isPending) {
    return (
      <div
        className={cn(CARD, CARD_QUIET, "space-y-2 p-3")}
        role="status"
        aria-label={t.querying()}
      >
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (query.isError) {
    const error = query.error;
    const message =
      error instanceof ApiError && error.status === 403
        ? t.noPermission()
        : t.queryFailed(error instanceof Error ? error.message : String(error));
    return (
      <div
        role="alert"
        className="text-muted-foreground rounded-[14px] border border-dashed p-3 text-sm"
      >
        {isModelGone(error) ? (
          <ModelGoneNotice
            title={title ?? `${t.toolTitle("cube_query")}（query_id: ${queryId}）`}
            used={[request as { model_id: string; view: string }]}
            sendText={sendText}
          />
        ) : (
          message
        )}
      </div>
    );
  }

  const { full, shown, cap, percents, unmatched } = table!;
  if (full.rows.length === 0) {
    return (
      <div className="text-muted-foreground rounded-[14px] border border-dashed p-3 text-sm">
        {t.noRows()}
      </div>
    );
  }
  return (
    <div className={cn(CARD, CARD_QUIET, "overflow-hidden")} data-slot="assistant-query-table">
      <div className="max-h-80 overflow-auto">
        <ResultTable
          result={{ ...shown, rows: pageRows }}
          percentColumns={percents}
          sort={sort}
          onSort={(column) => {
            setSort((current) =>
              current?.column === column
                ? { column, direction: current.direction === "asc" ? "desc" : "asc" }
                : { column, direction: "asc" },
            );
            setPage(0);
          }}
        />
      </div>
      {unmatched ? (
        <div
          className="text-muted-foreground border-t px-3 py-1.5 text-xs"
          data-slot="assistant-join-unmatched"
        >
          {t.joinUnmatched(unmatched.count, unmatched.examples)}
        </div>
      ) : null}
      {pageCount > 1 || full.rows.length > cap ? (
        <div className="text-muted-foreground flex items-center justify-between gap-2 border-t px-3 py-1.5 text-xs">
          <span>
            {t.rowsShown(Math.min((page + 1) * PAGE_SIZE, sortedRows.length), full.rows.length)}
          </span>
          {pageCount > 1 ? (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t.previousPage()}
                disabled={page === 0}
                onClick={() => setPage((current) => Math.max(0, current - 1))}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <span>
                {page + 1} / {pageCount}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t.nextPage()}
                disabled={page >= pageCount - 1}
                onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
