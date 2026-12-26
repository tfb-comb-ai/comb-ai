"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, FilterX } from "lucide-react";

import { ColumnMenu, type ColumnValues } from "@/components/data-grid/column-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { translate } from "@/i18n/runtime";
import { fitColumnWidth } from "@/lib/column-width";
import type { CollectionPreviewResult, ColumnCondition } from "@/lib/contracts.gen";
import type { GridSort } from "@/lib/preview-grid";
import { cn } from "@/lib/utils";










export interface PreviewGridProps {
  result: CollectionPreviewResult;
  page: number;
  pageSize: number;
  sort: GridSort | null;
  filters: ColumnCondition[];

  complete: boolean;

  stale?: boolean;
  compact?: boolean;

  summary: ReactNode;

  actions?: ReactNode;
  loadValues: (column: string, search: string) => Promise<ColumnValues>;
  onToggleSort: (column: string) => void;
  onSort: (column: string, direction: "asc" | "desc" | null) => void;
  onFilter: (column: string, next: ColumnCondition | null) => void;
  onClearAll: () => void;
}

export function PreviewGrid({
  result,
  page,
  pageSize,
  sort,
  filters,
  complete,
  stale = false,
  compact,
  summary,
  actions,
  loadValues,
  onToggleSort,
  onSort,
  onFilter,
  onClearAll,
}: PreviewGridProps) {
  const [widths, setWidths] = useState<Record<string, number>>({});

  const fitted = useMemo(
    () =>
      Object.fromEntries(
        result.columns.map((c) => [
          c.column,
          `${fitColumnWidth(
            c.label || c.column,
            result.rows.map((row) => row[c.column]),
          )}ch`,
        ]),
      ),
    [result],
  );
  const widthOf = (column: string) => widths[column] ?? fitted[column];
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 text-[11px]">
        <span className="text-muted-foreground">
          {result.columns.length} {translate("host:m_527ae8b43f0b")} {summary}
        </span>
        {complete && (filters.length > 0 || sort) && (
          <Button size="sm" variant="ghost" className="h-6 px-2" onClick={onClearAll}>
            <FilterX data-icon="inline-start" /> {translate("host:m_6806beaa4543")}{" "}
          </Button>
        )}
        {actions}
      </div>


      <Table
        data-dense-table
        containerClassName={cn(
          "flex-1 overflow-auto rounded-md border",
          compact ? "min-h-0" : "min-h-40",
        )}
        className="w-max min-w-full"
      >




        <TableHeader className="sticky top-0 z-10 [&_th]:h-7 [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
          <TableRow>

            <th
              scope="col"
              className="bg-muted text-muted-foreground h-7 w-px px-2 text-left align-middle text-[11px] font-semibold whitespace-nowrap"
            >
              {" "}
              {translate("host:m_1fc12f2e417b")}{" "}
            </th>
            {result.columns.map((c) => {
              const sorted = sort?.column === c.column;
              return (
                <TableHead
                  key={c.column}


                  title={`${c.label || c.column} · ${c.type}`}
                  className="relative"
                  style={{ width: widthOf(c.column), maxWidth: widthOf(c.column) }}
                >
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      className="hover:text-primary min-w-0 flex-1 truncate text-left"
                      disabled={!complete || stale}
                      title={
                        !complete ? translate("common:datasets.preview.fullOperations") : undefined
                      }
                      onClick={() => onToggleSort(c.column)}
                    >
                      {c.label || c.column}
                    </button>
                    {sorted &&
                      (sort.descending ? (
                        <ArrowDown className="size-3 shrink-0" />
                      ) : (
                        <ArrowUp className="size-3 shrink-0" />
                      ))}
                    {complete && !stale && (
                      <ColumnMenu
                        column={c.column}
                        type={c.type}
                        sorted={sorted ? (sort.descending ? "desc" : "asc") : null}
                        value={filters.find((f) => f.column === c.column)}
                        loadValues={(search) => loadValues(c.column, search)}
                        onSort={(direction) => onSort(c.column, direction)}
                        onChange={(next) => onFilter(c.column, next)}
                        onClearAll={onClearAll}
                      />
                    )}
                  </span>


                  <span
                    role="separator"
                    aria-label={translate("host:m_69567de20152", { v0: c.label || c.column })}
                    title={translate("host:m_501a2675367f")}
                    className="hover:bg-primary/60 active:bg-primary absolute inset-y-0 -right-px w-1.5 cursor-col-resize select-none"
                    onDoubleClick={() => setWidths(({ [c.column]: _dropped, ...rest }) => rest)}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      const th = event.currentTarget.parentElement as HTMLElement;
                      const from = event.clientX;
                      const start = th.getBoundingClientRect().width;
                      const move = (e: PointerEvent) =>
                        setWidths((w) => ({
                          ...w,
                          [c.column]: Math.max(60, start + e.clientX - from),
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
          {result.rows.map((row, i) => (
            <TableRow key={i}>




              <th
                scope="row"
                className="figure text-muted-foreground w-px px-2 py-1 text-left align-middle text-[11px] font-normal whitespace-nowrap"
              >
                {(page - 1) * pageSize + i + 1}
              </th>
              {result.columns.map((c) => (
                <TableCell
                  key={c.column}
                  title={String(row[c.column] ?? "")}
                  className="figure truncate"
                  style={{ maxWidth: widthOf(c.column) }}
                >
                  {String(row[c.column] ?? "—")}
                </TableCell>
              ))}
              <td aria-hidden />
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {result.rows.length === 0 && (
        <p className="text-muted-foreground text-sm">
          {" "}
          {translate(
            complete
              ? "common:codeRepo.datasetEditor.previewNoRows"
              : "common:datasets.preview.waiting",
          )}{" "}
        </p>
      )}
    </>
  );
}

export interface PreviewPagerProps {
  page: number;
  pages: number;
  pageSize: number;
  complete: boolean;

  available: number;
  stale?: boolean;

  running?: boolean;

  paging: boolean;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}

export function PreviewPager({
  page,
  pages,
  pageSize,
  complete,
  available,
  stale = false,
  running = false,
  paging,
  onPage,
  onPageSize,
}: PreviewPagerProps) {
  const [pageInput, setPageInput] = useState(String(page));

  useEffect(() => setPageInput(String(page)), [page]);
  function goToPage(next: number) {
    const bounded = Math.min(pages, Math.max(1, next));
    setPageInput(String(bounded));
    onPage(bounded);
  }
  return (
    <form
      data-slot="workspace-statusbar"
      aria-label={translate("host:m_07d56e4c3b42")}
      className="text-muted-foreground flex shrink-0 flex-wrap items-center justify-between gap-2 pt-1 text-[11px]"
      onSubmit={(event) => {
        event.preventDefault();
        const next = Number(pageInput);
        if (Number.isSafeInteger(next)) goToPage(next);
      }}
    >
      <div className="flex items-center gap-2">
        <span>
          {" "}
          {complete ? (
            <>
              {translate("host:m_af50a0fe2a50")} {page} / {pages} {translate("host:m_d24d3c99460c")}
            </>
          ) : (
            translate("common:datasets.preview.loadedPage", { page, count: available })
          )}
        </span>


        <Select value={String(pageSize)} onValueChange={(value) => onPageSize(Number(value))}>
          <SelectTrigger
            size="sm"
            aria-label={translate("host:m_6b38a75be24b")}
            className="h-6 w-28 text-[11px]"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[100, 200, 500, 1000].map((size) => (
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
          disabled={page <= 1 || paging || stale}
          onClick={() => goToPage(page - 1)}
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


          className="w-12 [appearance:textfield] text-center text-[11px] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          value={pageInput}
          onChange={(event) => setPageInput(event.target.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          className="h-6 px-2 text-[11px]"
          disabled={paging || stale}
        >
          {" "}
          {translate("host:m_afd0b9482dfa")}{" "}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 px-2 text-[11px]"
          disabled={page >= pages || paging || stale}
          title={
            running && page >= pages ? translate("common:datasets.preview.waiting") : undefined
          }
          onClick={() => goToPage(page + 1)}
        >
          {" "}
          {translate("host:m_8a8542f69648")}{" "}
        </Button>
      </div>
    </form>
  );
}
