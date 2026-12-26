"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import type { ColumnValues } from "@/components/data-grid/column-menu";
import { PreviewGrid, PreviewPager } from "@/components/datasets/preview-grid";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type {
  CollectionColumnValues,
  CollectionPreviewResult,
  ColumnCondition,
} from "@/lib/contracts.gen";
import { previewPageCount } from "@/lib/dataset-collection-form";
import { nextSort, rowsQuery, valuesQuery, withFilter, type GridSort } from "@/lib/preview-grid";

interface Props {
  assetId: string;
  versionId: string;
  number: number;
  imported: boolean;

  reason?: string;

  note?: string;

  action?: ReactNode;

  bare?: boolean;
}










export function VersionTableSample(props: Props) {

  return <VersionTableRows key={`${props.assetId}/${props.versionId}`} {...props} />;
}

function VersionTableRows({
  assetId,
  versionId,
  number,
  imported,
  reason,
  note,
  action,
  bare,
}: Props) {

  const base = `/platform/storage/${assetId}/versions/${versionId}/tables/${encodeURIComponent(assetId)}`;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(200);
  const [sort, setSort] = useState<GridSort | null>(null);
  const [filters, setFilters] = useState<ColumnCondition[]>([]);
  const query = rowsQuery(page, pageSize, sort, filters).toString();
  const rows = useQuery({
    queryKey: ["version-table-rows", assetId, versionId, query],
    queryFn: () => api.get<CollectionPreviewResult>(`${base}/rows?${query}`),
    placeholderData: keepPreviousData,
    retry: false,
  });

  const result = rows.data?.columns ? rows.data : undefined;
  const total = result?.total_rows ?? null;
  const matched = result?.matched_rows ?? 0;
  const pages = previewPageCount(
    total,
    matched,
    pageSize,
    filters.length > 0,
    result?.available_rows ?? 0,
  );
  const paging = rows.isFetching && !rows.isLoading;
  const filtered = filters.length > 0;
  function clearAll() {
    setSort(null);
    setFilters([]);
    setPage(1);
  }
  async function loadValues(column: string, search: string): Promise<ColumnValues> {
    const data = await api.get<CollectionColumnValues>(
      `${base}/values?${valuesQuery(column, search)}`,
    );
    return { values: data.values ?? [], distinct: data.distinct ?? 0, truncated: !!data.truncated };
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5" data-slot="version-table-sample">
      {bare ? null : (
        <Alert>
          <AlertDescription className="flex flex-col gap-1 text-xs">
            <span>{reason ? translate("host:m_f40c5fe0bcb7", { v0: reason }) : note}</span>
            <span>
              {translate("host:m_c49c0b8aac6b", { v0: number })}
              {imported ? `（${translate("host:m_8ab2872a83c4")}）` : ""}{" "}
              <Link
                className="underline"
                href={`/admin/datasets/edit?id=${encodeURIComponent(assetId)}&version=${encodeURIComponent(versionId)}`}
              >
                {translate("host:m_d639dd5af335")}
              </Link>
            </span>
            {action ? <span>{action}</span> : null}
          </AlertDescription>
        </Alert>
      )}
      {paging && (
        <p role="status" className="text-muted-foreground shrink-0 text-sm">
          {translate("host:m_55f1160162eb")}
        </p>
      )}
      {rows.isError && (
        <Alert variant="destructive">
          <AlertDescription className="break-words whitespace-pre-wrap">
            {rows.error.message}
            <Button size="sm" variant="outline" onClick={() => void rows.refetch()}>
              {translate("host:m_2a19181c23cb")}
            </Button>
            {(filtered || sort) && (
              <Button size="sm" variant="outline" onClick={clearAll}>
                {translate("host:m_6806beaa4543")}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {rows.isLoading && <Skeleton className="h-64 w-full" />}
      {result && (
        <>
          <PreviewGrid
            result={result}
            page={page}
            pageSize={pageSize}
            sort={sort}
            filters={filters}
            complete
            summary={
              filtered
                ? translate("host:m_c479c10b2152", { v0: matched, v1: total })
                : translate("host:m_56c52cc4f354", { v0: total })
            }
            loadValues={loadValues}
            onToggleSort={(column) => {
              setPage(1);
              setSort((current) => nextSort(current, column));
            }}
            onSort={(column, direction) => {
              setPage(1);
              setSort(direction ? { column, descending: direction === "desc" } : null);
            }}
            onFilter={(column, next) => {
              setPage(1);
              setFilters((current) => withFilter(current, column, next));
            }}
            onClearAll={clearAll}
          />
          <PreviewPager
            page={page}
            pages={pages}
            pageSize={pageSize}
            complete
            available={result.available_rows ?? 0}
            paging={paging}
            onPage={setPage}
            onPageSize={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </>
      )}
    </div>
  );
}
