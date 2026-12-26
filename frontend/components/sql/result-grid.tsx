"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { queryColumnLabel } from "@/i18n/record-text";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, FilterX, TableProperties } from "lucide-react";

import { ColumnMenu, type ColumnValues } from "@/components/data-grid/column-menu";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fitColumnWidth } from "@/lib/column-width";
import type { ColumnCondition, SqlResult } from "@/lib/contracts.gen";
import { formatCell, formatCount } from "@/lib/format";
import { resultColumnKey, viewSqlRows } from "@/lib/sql-result-view";
import { cn } from "@/lib/utils";


export type SqlTotal = number | "counting" | { error: string } | null;

export function SqlResultGrid({
  result,
  total = null,
  loading,
}: {
  result: SqlResult | null;
  total?: SqlTotal;
  loading: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(200);
  const [pageInput, setPageInput] = useState("1");
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [sort, setSort] = useState<{ column: string; descending: boolean } | null>(null);
  const [filters, setFilters] = useState<ColumnCondition[]>([]);
  useEffect(() => {
    setPage(1);
    setPageInput("1");
    setWidths({});
    setSort(null);
    setFilters([]);
  }, [result]);
  const visibleRows = useMemo(
    () => (result ? viewSqlRows(result, filters, sort) : []),
    [result, filters, sort],
  );
  const fitted = useMemo(
    () =>
      Object.fromEntries(
        (result?.columns ?? []).map((column, index) => [
          column.name,

          `${fitColumnWidth(
            queryColumnLabel(column, uiLocale),
            (result?.rows ?? []).map((row) => formatCell(row[index], column.type)),
          )}ch`,
        ]),
      ),
    [result, uiLocale],
  );
  const pages = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const currentPage = Math.min(page, pages);
  const rows = visibleRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const goToPage = (next: number) => {
    const bounded = Math.max(1, Math.min(pages, next));
    setPage(bounded);
    setPageInput(String(bounded));
  };
  const resetPage = () => {
    setPage(1);
    setPageInput("1");
  };
  const clearAll = () => {
    setSort(null);
    setFilters([]);
    resetPage();
  };
  const applySort = (column: string, direction: "asc" | "desc" | null) => {
    setSort(direction ? { column, descending: direction === "desc" } : null);
    resetPage();
  };
  const toggleSort = (column: string) => {
    setSort((current) =>
      current?.column !== column
        ? { column, descending: false }
        : current.descending
          ? null
          : { column, descending: true },
    );
    resetPage();
  };
  const setFilter = (column: string, next: ColumnCondition | null) => {
    setFilters((current) => [
      ...current.filter((item) => item.column !== column),
      ...(next ? [next] : []),
    ]);
    resetPage();
  };
  const loadValues = async (index: number, search: string): Promise<ColumnValues> => {
    const values = [
      ...new Set(
        (result?.rows ?? [])
          .map((row) => row[index])
          .filter((value) => value != null)
          .map(String),
      ),
    ]
      .filter((value) => value.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
      .sort((a, b) => a.localeCompare(b));
    return {
      values: values.slice(0, 200),
      distinct: values.length,
      truncated: values.length > 200,
    };
  };

  if (loading)
    return (
      <div className="space-y-2 p-4">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    );
  if (!result)
    return (
      <Empty className="border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TableProperties />
          </EmptyMedia>
          <EmptyTitle>{translate("host:m_960c5201b188")}</EmptyTitle>
          <EmptyDescription>{translate("host:m_c7d4a9e5fe99")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <section
      aria-label={translate("host:m_58a2323e2ef2")}
      className="flex min-h-0 flex-1 flex-col gap-1.5 p-2"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">

        <span className="text-muted-foreground">
          {translate("common:sql.result.columns", { n: result.columns.length })}
          {" · "}
          {!result.truncated ? (
            translate("common:sql.result.total", { n: formatCount(result.row_count) })
          ) : typeof total === "number" ? (
            <>
              {translate("common:sql.result.total", { n: formatCount(total) })}
              {" · "}
              <span className="text-warning-foreground">
                {translate("common:sql.result.shown", { n: formatCount(result.row_count) })}
              </span>
            </>
          ) : (
            <>
              <span className="text-warning-foreground">
                {translate("common:sql.result.partial", { n: formatCount(result.row_count) })}
              </span>
              {" · "}
              <span title={total && typeof total === "object" ? total.error : undefined}>
                {translate(
                  total && typeof total === "object"
                    ? "common:sql.result.countFailed"
                    : "common:sql.result.counting",
                )}
              </span>
            </>
          )}
          {filters.length ? translate("host:m_2fae313bdbaa", { v0: visibleRows.length }) : ""}
          {" · "}
          <span className="figure">{formatCount(result.duration_ms)}</span> ms
        </span>
        {(filters.length > 0 || sort) && (
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={clearAll}>
            <FilterX /> {translate("host:m_6806beaa4543")}{" "}
          </Button>
        )}
        <span className="text-muted-foreground">{translate("host:m_1c96d6683cc8")}</span>
      </div>
      <Table
        data-dense-table
        containerClassName="min-h-40 flex-1 overflow-auto rounded-md border"
        className="w-max min-w-full"
      >
        <TableHeader className="sticky top-0 z-10 [&_th]:h-7 [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
          <TableRow>
            <th
              scope="col"
              className="bg-muted text-muted-foreground h-7 w-px px-2 text-left text-[11px] font-semibold whitespace-nowrap"
            >
              {" "}
              {translate("host:m_1fc12f2e417b")}{" "}
            </th>
            {result.columns.map((column, colIndex) => {
              const key = resultColumnKey(result, colIndex);
              const sorted = sort?.column === key;
              return (
                <TableHead
                  key={key}
                  className="relative"
                  title={`${queryColumnLabel(column, uiLocale)} · ${column.type}`}
                  style={{
                    width: widths[column.name] ?? fitted[column.name],
                    maxWidth: widths[column.name] ?? fitted[column.name],
                  }}
                >
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      className="hover:text-primary min-w-0 flex-1 truncate text-left"
                      onClick={() => toggleSort(key)}
                    >
                      {queryColumnLabel(column, uiLocale)}
                    </button>
                    {sorted &&
                      (sort.descending ? (
                        <ArrowDown className="size-3 shrink-0" />
                      ) : (
                        <ArrowUp className="size-3 shrink-0" />
                      ))}
                    <ColumnMenu
                      key={`${key}-${result.row_count}`}
                      column={key}
                      type={column.type}
                      sorted={sorted ? (sort.descending ? "desc" : "asc") : null}
                      value={filters.find((item) => item.column === key)}
                      loadValues={(search) => loadValues(colIndex, search)}
                      onSort={(direction) => applySort(key, direction)}
                      onChange={(next) => setFilter(key, next)}
                      onClearAll={clearAll}
                    />
                  </span>
                  <span
                    role="separator"
                    aria-label={translate("host:m_69567de20152", {
                      v0: queryColumnLabel(column, uiLocale),
                    })}
                    title={translate("host:m_501a2675367f")}
                    className="hover:bg-primary/60 active:bg-primary absolute inset-y-0 -right-px w-1.5 cursor-col-resize select-none"
                    onDoubleClick={() => setWidths(({ [column.name]: _dropped, ...rest }) => rest)}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      const th = event.currentTarget.parentElement as HTMLElement;
                      const from = event.clientX;
                      const start = th.getBoundingClientRect().width;
                      const move = (e: PointerEvent) =>
                        setWidths((current) => ({
                          ...current,
                          [column.name]: Math.max(60, start + e.clientX - from),
                        }));
                      const up = () => {
                        window.removeEventListener("pointermove", move);
                        window.removeEventListener("pointerup", up);
                      };
                      window.addEventListener("pointermove", move);
                      window.addEventListener("pointerup", up);
                    }}
                  />
                </TableHead>
              );
            })}


            <th aria-hidden className="bg-muted" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={(currentPage - 1) * pageSize + index}>
              <th
                scope="row"
                className="figure text-muted-foreground w-px px-2 py-1 text-left text-[11px] font-normal whitespace-nowrap"
              >
                {(currentPage - 1) * pageSize + index + 1}
              </th>
              {result.columns.map((column, colIndex) => (
                <TableCell
                  key={colIndex}
                  title={String(row[colIndex] ?? "")}
                  className={cn(
                    "figure truncate",
                    ["integer", "decimal", "float"].includes(column.type) && "text-right",
                  )}
                  style={{ maxWidth: widths[column.name] ?? fitted[column.name] }}
                >
                  {formatCell(row[colIndex], column.type)}
                </TableCell>
              ))}
              <td aria-hidden />
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {visibleRows.length === 0 && (
        <p className="text-muted-foreground text-xs">
          {result.rows.length ? translate("host:m_bfb655e69d81") : translate("host:m_25d075d58da1")}
        </p>
      )}
      <form
        aria-label={translate("host:m_53bbcda10dfa")}
        className="text-muted-foreground flex shrink-0 flex-wrap items-center justify-between gap-2 text-[11px]"
        onSubmit={(event) => {
          event.preventDefault();
          const target = Number(pageInput);
          if (Number.isSafeInteger(target)) goToPage(target);
        }}
      >
        <div className="flex items-center gap-2">
          <span>
            {" "}
            {translate("host:m_af50a0fe2a50")} {currentPage} / {pages}{" "}
            {translate("host:m_d24d3c99460c")}{" "}
          </span>
          <Select
            value={String(pageSize)}
            onValueChange={(value) => {
              setPageSize(Number(value));
              setPage(1);
              setPageInput("1");
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={translate("host:m_6b38a75be24b")}
              className="h-6 w-28 text-[11px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[100, 200, 500].map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {" "}
                  {translate("host:m_8c932f987c21")} {size} {translate("host:m_4cc7b00050cb")}{" "}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={currentPage <= 1}
            onClick={() => goToPage(currentPage - 1)}
          >
            {" "}
            {translate("host:m_c9b9ae7a6144")}{" "}
          </Button>
          <Input
            type="number"
            size="sm"
            min={1}
            max={pages}
            aria-label={translate("host:m_e6944bbd76f0")}
            className="w-12 text-center text-[11px]"
            value={pageInput}
            onChange={(event) => setPageInput(event.target.value)}
          />
          <Button type="submit" size="sm" variant="outline" className="h-6 px-2 text-[11px]">
            {" "}
            {translate("host:m_afd0b9482dfa")}{" "}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={currentPage >= pages}
            onClick={() => goToPage(currentPage + 1)}
          >
            {" "}
            {translate("host:m_8a8542f69648")}{" "}
          </Button>
        </div>
      </form>
    </section>
  );
}
