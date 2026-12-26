"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { queryColumnLabel } from "@/i18n/record-text";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ArrowDown, ArrowDownUp, ArrowUp, TableProperties } from "lucide-react";
import type { QueryResult } from "@/lib/contracts.gen";
import { fitColumnWidth } from "@/lib/column-width";
import { formatCell } from "@/lib/format";
import { cn } from "@/lib/utils";

const NUMERIC = new Set(["decimal", "integer", "float"]);

export interface ResultTableProps {
  result: QueryResult | null;
  loading?: boolean;

  scales?: Record<string, number | null | undefined>;

  percentColumns?: ReadonlySet<string>;

  emptyHint?: string;

  sort?: { column: string; direction: "asc" | "desc" } | null;
  onSort?: (column: string) => void;
}

export function ResultTable({
  result,
  loading = false,
  scales = {},
  percentColumns,
  emptyHint = translate("host:m_470c943681cc"),
  sort = null,
  onSort,
}: ResultTableProps) {
  const { locale: uiLocale } = useLocale();

  if (loading) {
    return (
      <div className="space-y-2 p-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
    );
  }

  if (!result) {
    return (
      <Empty className="border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TableProperties />
          </EmptyMedia>
          <EmptyTitle>{translate("host:m_960c5201b188")}</EmptyTitle>
          <EmptyDescription>{emptyHint}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }


  const widths = Object.fromEntries(
    result.columns.map((column, index) => [
      column.name,
      `${fitColumnWidth(
        queryColumnLabel(column, uiLocale),
        result.rows.map((row) => row[index]),
      )}ch`,
    ]),
  );

  if (result.rows.length === 0) {
    return (
      <Empty className="border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TableProperties />
          </EmptyMedia>
          <EmptyTitle>{translate("host:m_a6b9f993bc31")}</EmptyTitle>
          <EmptyDescription>{translate("host:m_721f42e00f04")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (


    <ScrollArea className="h-full w-full">




      <Table data-dense-table containerClassName="w-max min-w-full overflow-x-visible">
        <TableHeader className="sticky top-0 z-10 [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
          <TableRow className="hover:bg-transparent">
            {result.columns.map((column) => {
              const numeric = NUMERIC.has(column.type);
              const label = queryColumnLabel(column, uiLocale);
              const active = sort?.column === column.name;
              const icon = active ? (
                sort.direction === "asc" ? (
                  <ArrowUp className="size-3.5" />
                ) : (
                  <ArrowDown className="size-3.5" />
                )
              ) : (
                <ArrowDownUp className="text-muted-foreground size-3.5" />
              );
              return (
                <TableHead
                  key={column.name}
                  style={{ width: widths[column.name], maxWidth: widths[column.name] }}
                  className={cn("truncate", numeric && "text-right")}
                  aria-sort={
                    active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"
                  }

                  scope="col"
                >
                  {onSort ? (
                    <button
                      type="button"
                      className="hover:text-foreground inline-flex w-full items-center justify-between gap-1 text-left font-medium"
                      onClick={() => onSort(column.name)}
                    >
                      <span className="truncate">{label}</span>
                      {icon}
                    </button>
                  ) : (
                    <span className="font-medium">{label}</span>
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.rows.map((row, rowIndex) => (
            <TableRow key={rowIndex}>
              {result.columns.map((column, colIndex) => {
                const numeric = NUMERIC.has(column.type);
                return (
                  <TableCell
                    key={column.name}
                    style={{ maxWidth: widths[column.name] }}
                    className={cn(
                      "truncate",
                      numeric && "figure text-right",
                      !numeric && "text-foreground/90",
                    )}
                  >
                    {formatCell(row[colIndex], column.type, {
                      scale: scales[column.name] ?? null,
                      percent: percentColumns?.has(column.name),
                    })}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}
