"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useMemo, useState } from "react";
import { Filter, Search, Table2 } from "lucide-react";

import { ConditionRows, SortRows } from "@/components/flow/column-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ColumnCondition,
  ColumnRef,
  SortColumn,
  TableDetail,
  TablePreview,
  TableRef,
} from "@/lib/contracts.gen";
import { formatBytes, formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";


type Loadable<T> = { data?: T; isLoading: boolean; isError: boolean; error: unknown };





export type PreviewControls = {
  state: Loadable<TablePreview>;

  run: (filters: ColumnCondition[], orderBy: SortColumn[]) => void;
};















export function TableBrowser({
  title,
  subtitle,
  badge,
  tables,
  detail,
  picked,
  onPick,
  onOpenChange,
  preview,
}: {
  title: string;
  subtitle: string;
  badge?: string;
  tables: Loadable<TableRef[]>;
  detail: Loadable<TableDetail>;
  picked: string | null;
  onPick: (table: string) => void;
  onOpenChange: (open: boolean) => void;
  preview?: PreviewControls;
}) {
  const { locale: uiLocale } = useLocale();

  const [keyword, setKeyword] = useState("");

  const all = useMemo(() => tables.data ?? [], [tables.data]);
  const shown = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    return k ? all.filter((t) => t.name.toLowerCase().includes(k)) : all;
  }, [all, keyword]);

  const columns = detail.data?.columns ?? [];

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[82vh] max-h-[860px] w-[min(1200px,94vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="px-4 py-3">
          <DialogTitle className="flex items-center gap-2">
            <Table2 className="text-muted-foreground size-4" />
            {title}
            {badge ? (
              <Badge variant="secondary" className="figure ml-1 h-5 rounded-sm px-1.5 text-[10px]">
                {badge}
              </Badge>
            ) : null}
          </DialogTitle>
          <DialogDescription>
            {subtitle}
            {translate("host:m_76e547a8fa54")} {all.length} {translate("host:m_27f8e6508959")}{" "}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 border-t">
          <div className="flex w-64 shrink-0 flex-col border-r">
            <div className="relative p-2">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2" />
              <Input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder={translate("host:m_14da613243b0")}
                className="h-8 pl-7 text-xs"
              />
            </div>


            <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:!block">
              <div className="px-1.5 pb-1.5">
                {tables.isLoading ? <Skeleton className="h-8 w-full" /> : null}
                {tables.isError ? (
                  <p className="text-destructive p-2 text-xs">
                    {" "}
                    {translate("host:m_e42e068d9a9a")}
                    {(tables.error as Error).message}
                  </p>
                ) : null}
                {shown.map((t) => (
                  <button
                    key={`${t.schema_name}.${t.name}`}
                    type="button"
                    onClick={() => onPick(t.name)}


                    title={
                      t.row_estimate === null || t.row_estimate === undefined
                        ? undefined
                        : translate("host:m_230c1993a025", { v0: formatCount(t.row_estimate) })
                    }
                    className={cn(
                      "flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-left",
                      picked === t.name ? "bg-sidebar-accent" : "hover:bg-muted/60",
                    )}
                  >
                    <span className="figure min-w-0 flex-1 truncate text-xs">
                      {localizedRecordField(t, "name", uiLocale)}
                    </span>
                    {t.kind === "view" ? (
                      <Badge
                        variant="secondary"
                        className="h-4 shrink-0 rounded-sm px-1 text-[10px]"
                      >
                        {" "}
                        {translate("host:m_1c5c06713870")}{" "}
                      </Badge>
                    ) : null}


                    {t.size_bytes === null || t.size_bytes === undefined ? null : (
                      <span className="figure text-muted-foreground shrink-0 text-[10px]">
                        {formatBytes(t.size_bytes)}
                      </span>
                    )}
                  </button>
                ))}
                {all.length > 0 && shown.length === 0 ? (
                  <p className="text-muted-foreground p-2 text-xs">
                    {translate("host:m_1d8be520205d")}
                    {keyword}
                    {translate("host:m_5d1dea7e4764")}
                  </p>
                ) : null}
                {!tables.isLoading && all.length === 0 ? (
                  <p className="text-muted-foreground p-2 text-xs">
                    {translate("host:m_1d7aee80b9ad")}
                  </p>
                ) : null}
              </div>
            </ScrollArea>
          </div>

          {!picked ? (
            <p className="text-muted-foreground p-4 text-sm">{translate("host:m_5e49c8a409d3")}</p>
          ) : detail.isLoading ? (
            <div className="flex-1 space-y-2 p-4">
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : detail.isError ? (
            <p className="text-destructive p-4 text-xs">{(detail.error as Error).message}</p>
          ) : (
            <div className="flex min-w-0 flex-1 flex-col">


              <section className="flex max-h-[42%] min-h-0 flex-none flex-col">
                <h3 className="text-muted-foreground px-4 pt-3 pb-2 text-xs font-medium">
                  {" "}
                  {translate("host:m_2dd5c069f60e")} {columns.length}
                </h3>
                <ScrollArea className="min-h-0 flex-1 px-4">
                  <table className="w-full text-xs">
                    <thead className={STICKY_HEAD}>
                      <tr className="text-muted-foreground">
                        <th className="px-2 py-1 text-left font-normal">
                          {translate("host:m_1782018cbb09")}
                        </th>
                        <th className="px-2 py-1 text-left font-normal">
                          {translate("host:m_ba40014ff496")}
                        </th>
                        <th className="px-2 py-1 text-left font-normal">
                          {translate("host:m_6f0318cda678")}
                        </th>
                        <th className="px-2 py-1 text-left font-normal">
                          {translate("host:m_508bf3307053")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {columns.map((c) => (
                        <tr key={c.name} className="border-t">
                          <td className="figure px-2 py-1 whitespace-nowrap">
                            {localizedRecordField(c, "name", uiLocale)}
                          </td>
                          <td className="text-muted-foreground px-2 py-1 whitespace-nowrap">
                            {c.type}
                          </td>
                          <td className="text-muted-foreground px-2 py-1 whitespace-nowrap">
                            {c.nullable
                              ? translate("host:m_b5141d3d19e9")
                              : translate("host:m_0c70665b6eb6")}
                          </td>
                          <td className="text-muted-foreground px-2 py-1">{c.comment || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <ScrollBar orientation="horizontal" />
                </ScrollArea>
              </section>



              <RowsPane
                key={picked}
                columns={columns}
                sample={detail.data?.sample ?? []}
                sampleError={detail.data?.sample_error}
                preview={preview}
              />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}







const STICKY_HEAD = "bg-muted sticky top-0 z-10";


const usable = <T extends { column: string }>(rows: T[]) => rows.filter((r) => r.column.trim());







function RowsPane({
  columns,
  sample,
  sampleError,
  preview,
}: {
  columns: ColumnRef[];
  sample: Record<string, unknown>[];
  sampleError?: string;
  preview?: PreviewControls;
}) {
  const { locale: uiLocale } = useLocale();

  const [filters, setFilters] = useState<ColumnCondition[]>([]);
  const [orderBy, setOrderBy] = useState<SortColumn[]>([]);
  const [open, setOpen] = useState(false);

  const result = preview?.state.data;

  const cols = result?.columns?.length ? result.columns : columns;
  const rows = preview ? (result?.rows ?? []) : sample;
  const dataError = preview
    ? preview.state.isError
      ? (preview.state.error as Error).message
      : ""
    : (sampleError ?? "");
  const known = columns.map((c) => c.name);
  const active = usable(filters).length + usable(orderBy).length;

  return (
    <section className="flex min-h-0 flex-1 flex-col border-t">
      <div className="flex items-center gap-2 px-4 pt-3 pb-2">
        <h3 className="text-muted-foreground text-xs font-medium">
          {" "}
          {translate("host:m_633b18c3c498")}{" "}
          {preview?.state.isLoading
            ? translate("host:m_9387c3e4c339")
            : translate("host:m_df4fb2cfbf79", { v0: rows.length })}
          {result?.truncated ? (
            <span className="ml-1">
              {translate("host:m_043bf1fa7d28")} {rows.length} {translate("host:m_39aac487d527")}
            </span>
          ) : null}
        </h3>
        {preview ? (
          <Button
            variant={open ? "secondary" : "ghost"}
            size="sm"
            className="ml-auto h-7 text-xs"
            onClick={() => setOpen((v) => !v)}
          >
            <Filter /> {translate("host:m_96a5252eb680")}
            {active > 0 ? ` · ${active}` : ""}
          </Button>
        ) : null}
      </div>

      {open && preview ? (
        <div className="bg-muted/30 space-y-2 border-y px-4 py-2.5">
          <ConditionRows known={known} value={filters} onChange={setFilters} />
          <SortRows known={known} value={orderBy} onChange={setOrderBy} />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="h-7 text-xs"
              disabled={preview.state.isLoading}
              onClick={() => preview.run(usable(filters), usable(orderBy))}
            >
              {" "}
              {translate("host:m_63c73c4730f4")}{" "}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                setFilters([]);
                setOrderBy([]);
                preview.run([], []);
              }}
            >
              {" "}
              {translate("host:m_cb5d682bac3d")}{" "}
            </Button>
            <span className="text-muted-foreground text-[11px]">
              {" "}
              {translate("host:m_7827f9ffefb0")}{" "}
            </span>
          </div>
          {result?.sql ? (
            <code className="figure text-muted-foreground block text-[11px] break-all">
              {result.sql}
            </code>
          ) : null}
        </div>
      ) : null}

      {dataError ? (
        <p className="text-destructive px-4 pb-2 text-xs whitespace-pre-wrap">{dataError}</p>
      ) : null}

      <ScrollArea className="min-h-0 flex-1 px-4 pb-3">
        {preview?.state.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <table className="w-full text-[11px]">
            <thead className={STICKY_HEAD}>
              <tr>
                {cols.map((c) => (
                  <th
                    key={c.name}
                    className="text-muted-foreground px-2 py-1 text-left font-normal whitespace-nowrap"
                  >
                    {localizedRecordField(c, "name", uiLocale)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-t">
                  {cols.map((c) => (
                    <td key={c.name} className="figure px-2 py-1 whitespace-nowrap">
                      {String((row as Record<string, unknown>)[c.name] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
    </section>
  );
}
