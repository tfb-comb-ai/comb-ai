"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Download } from "@/components/icons/animated";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fitColumnWidth } from "@/lib/column-width";
import type { DatasetColumn } from "@/lib/contracts.gen";
import { saveToDownloadCenter } from "@/lib/download-center";

interface DataPreviewTableProps {
  rows: Record<string, unknown>[];

  columnTypes: Record<string, DatasetColumn["type"]>;
  emptyMessage?: string;

  totalRows?: number;

  truncated?: boolean;
}

const NUMERIC_TYPES = new Set<DatasetColumn["type"]>(["integer", "decimal"]);





export function DataPreviewTable({
  rows,
  columnTypes,
  emptyMessage,
  totalRows,
  truncated,
}: DataPreviewTableProps) {
  const { locale: uiLocale } = useLocale();

  const columns = useMemo(() => Object.keys(columnTypes), [columnTypes]);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});

  const filtered = useMemo(
    () =>
      rows.filter((row) =>
        columns.every((col) => {
          const raw = filters[col];
          if (!raw) return true;
          return String(row[col] ?? "")
            .toLowerCase()
            .includes(raw.toLowerCase());
        }),
      ),
    [rows, columns, filters],
  );

  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const numeric = NUMERIC_TYPES.has(columnTypes[sort.key]);
    const factor = sort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      const cmp = numeric
        ? Number(av) - Number(bv)
        : String(av ?? "").localeCompare(String(bv ?? ""));
      return cmp * factor;
    });
  }, [filtered, sort, columnTypes]);

  const toggleSort = (col: string) => {
    setSort((current) =>
      current?.key === col
        ? current.dir === "asc"
          ? { key: col, dir: "desc" }
          : null
        : { key: col, dir: "asc" },
    );
  };


  const downloadFile = (blob: Blob, filename: string) => void saveToDownloadCenter(blob, filename);

  const downloadCsv = () => {
    const header = columns.join(",");
    const body = sorted.map((row) => columns.map((col) => csvCell(row[col])).join(",")).join("\n");
    downloadFile(
      new Blob([`${header}\n${body}`], { type: "text/csv;charset=utf-8" }),
      translate("host:m_b09c0bdca702"),
    );
  };

  const downloadExcel = () => {
    downloadFile(
      new Blob([spreadsheetXml(columns, sorted)], {
        type: "application/vnd.ms-excel;charset=utf-8",
      }),
      translate("host:m_13b609a9b9a6"),
    );
  };


  const widths = Object.fromEntries(
    columns.map((col) => [
      col,
      `${fitColumnWidth(
        col,
        rows.map((row) => row[col]),
        { min: 12 },
      )}ch`,
    ]),
  );

  if (rows.length === 0) {
    return (
      <p className="text-muted-foreground p-4 text-sm">
        {emptyMessage ?? translate("host:m_d807d36512d3")}
      </p>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b p-2">
        <span className="text-muted-foreground text-xs">
          {sorted.length} / {rows.length} {translate("host:m_4cc7b00050cb")}{" "}
          {truncated && totalRows && totalRows > rows.length
            ? translate("host:m_0b23b2256b66", { v0: totalRows, v1: rows.length })
            : null}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Download /> {translate("host:m_4673a2306165")}{" "}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={downloadCsv}>CSV</DropdownMenuItem>
            <DropdownMenuItem onClick={downloadExcel}>Excel</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ScrollArea className="min-h-0 flex-1">



        <Table data-dense-table containerClassName="w-max min-w-full overflow-x-visible">
          <TableHeader className="sticky top-0 z-10 [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
            <TableRow>
              {columns.map((col) => (
                <TableHead
                  key={col}
                  style={{ width: widths[col], maxWidth: widths[col] }}
                  className="truncate"
                >
                  <button
                    type="button"
                    className="figure flex items-center gap-1 text-xs font-medium"
                    onClick={() => toggleSort(col)}
                  >
                    {col}
                    {sort?.key === col ? (
                      sort.dir === "asc" ? (
                        <ArrowUp className="size-3" />
                      ) : (
                        <ArrowDown className="size-3" />
                      )
                    ) : (
                      <ArrowUpDown className="text-muted-foreground/40 size-3" />
                    )}
                  </button>
                  <Input
                    size="sm"
                    className="figure mt-1 text-[10px]"
                    placeholder={translate("host:m_b5f15473fdc0")}
                    value={filters[col] ?? ""}
                    onChange={(e) => setFilters((f) => ({ ...f, [col]: e.target.value }))}
                  />
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((row, i) => (
              <TableRow key={i}>
                {columns.map((col) => (
                  <TableCell
                    key={col}
                    style={{ maxWidth: widths[col] }}
                    className="figure truncate text-xs"
                  >
                    {String(row[col] ?? "")}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
    </div>
  );
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}







function spreadsheetXml(columns: string[], rows: Record<string, unknown>[]): string {
  const headerRow = `<Row>${columns
    .map((c) => `<Cell><Data ss:Type="String">${xmlEscape(c)}</Data></Cell>`)
    .join("")}</Row>`;
  const dataRows = rows
    .map(
      (row) =>
        `<Row>${columns
          .map(
            (c) => `<Cell><Data ss:Type="String">${xmlEscape(String(row[c] ?? ""))}</Data></Cell>`,
          )
          .join("")}</Row>`,
    )
    .join("");
  return (
    '<?xml version="1.0"?>\n' +
    '<?mso-application progid="Excel.Sheet"?>\n' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
    'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n' +
    translate("host:m_ef868027ccc3") +
    `  <Table>${headerRow}${dataRows}</Table>\n` +
    " </Worksheet>\n" +
    "</Workbook>\n"
  );
}
