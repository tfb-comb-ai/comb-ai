"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Filter,
  Loader2,
  Maximize2,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { Download } from "@/components/icons/animated";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  ColumnCondition,
  DebugColumn,
  DebugColumnStats,
  DebugPage,
  DebugStats,
} from "@/lib/contracts.gen";
import type { NodeView } from "@/lib/hooks";
import { EMPTY_VIEW, downloadNodeData, useNodeData, useNodeStats } from "@/lib/hooks";
import { cn } from "@/lib/utils";

type Pane = "data" | "stats" | "schema";

const PANES: { key: Pane; label: string }[] = [
  {
    key: "data",
    get label() {
      return translate("host:m_5440f7424f28");
    },
  },
  {
    key: "stats",
    get label() {
      return translate("host:m_89abe8c6ac13");
    },
  },
  {
    key: "schema",
    get label() {
      return translate("host:m_3b15fa5b2ac0");
    },
  },
];

const PAGE_SIZES = [100, 200, 500, 1000];












export function ResultPanes({
  workflowId,
  nodeId,
  label,
  runToken,
  note,
  onExpand,
  className,
}: {
  workflowId: string;
  nodeId: string;
  label: string;

  runToken: string;

  note?: string;

  onExpand?: () => void;
  className?: string;
}) {
  const { locale: uiLocale } = useLocale();

  const [pane, setPane] = useState<Pane>("data");
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(100);
  const [downloading, setDownloading] = useState(false);
  const [view, setView] = useState<NodeView>(EMPTY_VIEW);



  const [scope, setScope] = useState(`${nodeId}|${runToken}`);
  if (scope !== `${nodeId}|${runToken}`) {
    setScope(`${nodeId}|${runToken}`);
    setView(EMPTY_VIEW);
    setOffset(0);
  }

  const data = useNodeData(workflowId, nodeId, { offset, limit, runToken, view });

  const stats = useNodeStats(workflowId, nodeId, { enabled: pane === "stats", runToken, view });

  const page = data.data;
  const total = page?.total ?? 0;
  const columns = page?.columns ?? [];
  const narrowed = Boolean(view.search || view.filters.length);


  const changeView = (next: Partial<NodeView>) => {
    setView((current) => ({ ...current, ...next }));
    setOffset(0);
  };

  const onDownload = async (format: "csv" | "xlsx") => {
    setDownloading(true);
    try {
      await downloadNodeData(workflowId, nodeId, format, view);
    } catch (error) {
      toast.error(translate("host:m_8a03e35ad323"), {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className={cn("flex min-h-0 min-w-0", className)}>

      <div className="bg-muted/30 flex w-14 shrink-0 flex-col gap-0.5 border-r p-1">
        {PANES.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setPane(item.key)}
            className={cn(
              "rounded-sm px-1 py-1.5 text-xs",
              pane === item.key
                ? "bg-background text-primary font-medium shadow-sm"
                : "text-muted-foreground hover:bg-background/60",
            )}
          >
            {localizedRecordField(item, "label", uiLocale)}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b px-2">
          <span className="figure text-muted-foreground shrink-0 text-[11px]">
            {page?.oversized
              ? translate("host:m_3e2ff397b368")
              : `Dataset(${total},${columns.length})`}
          </span>
          {narrowed ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-5 shrink-0 px-1.5 text-[10px]"
              onClick={() => changeView({ search: "", filters: [] })}
            >
              <X className="size-3" /> {translate("host:m_a92ce73c9b65")}{" "}
            </Button>
          ) : null}
          {!page?.oversized && !page?.expired ? (
            <div className="relative min-w-0 flex-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-1.5 size-3 -translate-y-1/2" />
              <Input
                size="sm"
                className="pl-6 text-[11px]"
                placeholder={translate("host:m_f0edf4160faa")}
                value={view.search}
                onChange={(e) => changeView({ search: e.target.value })}
              />
            </div>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {pane === "data" ? (
              <>
                <span className="text-muted-foreground text-[11px]">
                  {translate("host:m_13d61fea9f17")}
                </span>
                <Select
                  value={String(limit)}
                  onValueChange={(v) => {
                    setLimit(Number(v));
                    setOffset(0);
                  }}
                >
                  <SelectTrigger size="sm" className="h-6 w-[74px] text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGE_SIZES.map((size) => (
                      <SelectItem key={size} value={String(size)} className="figure text-xs">
                        {size}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  aria-label={translate("host:m_4593b9ea648f")}
                  disabled={downloading || total === 0}
                >
                  {downloading ? <Loader2 className="animate-spin" /> : <Download />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">


                <DropdownMenuItem onClick={() => void onDownload("csv")}>
                  CSV（{total} {translate("host:m_4cc7b00050cb")}
                  {narrowed ? translate("host:m_e9bd1fbf9746") : ""}）
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void onDownload("xlsx")}>
                  Excel（{total} {translate("host:m_4cc7b00050cb")}
                  {narrowed ? translate("host:m_e9bd1fbf9746") : ""}）
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {onExpand ? (
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={translate("host:m_bc22d3e7ea73")}
                onClick={onExpand}
              >
                <Maximize2 />
              </Button>
            ) : null}
          </div>
        </div>

        {data.isLoading ? (
          <Note>{translate("host:m_346ff60e6c7c")}</Note>
        ) : data.isError ? (
          <Note>
            {translate("host:m_a4dd3f9b9bfa")}
            {String((data.error as Error)?.message ?? data.error)}
          </Note>
        ) : page?.expired ? (
          <Problem title={translate("host:m_425b1ad35db2")}>
            {translate("host:m_446f07789764")}
          </Problem>
        ) : page?.oversized ? (
          <Problem title={translate("host:m_bcedb13f4823")}>


{" "}
            {translate("host:m_6995c0f579f6")}{" "}
          </Problem>
        ) : total === 0 && page?.value !== undefined && page?.value !== null && !narrowed ? (




          <ScalarPane value={page.value} />
        ) : total === 0 ? (
          <Note>
            {narrowed ? translate("host:m_207c04c3e4ae") : note || translate("host:m_6ff01be831b8")}
          </Note>
        ) : pane === "data" ? (
          <DataPane
            page={page!}
            offset={offset}
            limit={limit}
            total={total}
            onOffset={setOffset}
            fetching={data.isFetching}
            view={view}
            onView={changeView}
          />
        ) : pane === "schema" ? (
          <SchemaPane page={page!} />
        ) : (
          <StatsPane stats={stats.data} loading={stats.isLoading} />
        )}
      </div>
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  return <p className="text-muted-foreground p-3 text-xs leading-snug">{children}</p>;
}








function Problem({ title, children }: { title: string; children: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="p-2">
      <Alert variant="destructive">
        <TriangleAlert />
        <AlertTitle className="text-xs">{title}</AlertTitle>
        <AlertDescription className="text-[11px] leading-snug">{children}</AlertDescription>
      </Alert>
    </div>
  );
}


const TEXT_OPS: { value: NonNullable<ColumnCondition["operator"]>; label: string }[] = [
  {
    value: "like",
    get label() {
      return translate("host:m_107319b8b39d");
    },
  },
  {
    value: "eq",
    get label() {
      return translate("host:m_4bc69a0562ff");
    },
  },
  {
    value: "ne",
    get label() {
      return translate("host:m_9678e3a7cb3c");
    },
  },
  {
    value: "is_null",
    get label() {
      return translate("host:m_6f0db35f5cdb");
    },
  },
  {
    value: "not_null",
    get label() {
      return translate("host:m_50f1f5b3c974");
    },
  },
];
const NUMBER_OPS: typeof TEXT_OPS = [
  {
    value: "eq",
    get label() {
      return translate("host:m_4bc69a0562ff");
    },
  },
  {
    value: "ne",
    get label() {
      return translate("host:m_9678e3a7cb3c");
    },
  },
  {
    value: "gt",
    get label() {
      return translate("host:m_b4614ab230a5");
    },
  },
  { value: "gte", label: "≥" },
  {
    value: "lt",
    get label() {
      return translate("host:m_a39accd3595f");
    },
  },
  { value: "lte", label: "≤" },
  {
    value: "is_null",
    get label() {
      return translate("host:m_6f0db35f5cdb");
    },
  },
  {
    value: "not_null",
    get label() {
      return translate("host:m_50f1f5b3c974");
    },
  },
];

const NO_VALUE = new Set(["is_null", "not_null"]);

function ColumnFilter({
  column,
  value,
  onChange,
}: {
  column: DebugColumn;
  value?: ColumnCondition;
  onChange: (next: ColumnCondition | null) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const numeric = column.type === "integer" || column.type === "decimal";
  const ops = numeric ? NUMBER_OPS : TEXT_OPS;
  const [operator, setOperator] = useState<NonNullable<ColumnCondition["operator"]>>(
    value?.operator ?? (numeric ? "eq" : "like"),
  );
  const [text, setText] = useState(value?.values?.[0] ?? "");
  const active = Boolean(value);

  const apply = () => {
    if (NO_VALUE.has(operator)) return onChange({ column: column.name, operator, values: [] });
    if (!text.trim()) return onChange(null);
    onChange({ column: column.name, operator, values: [text] });
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={translate("host:m_d63518fc0af8", { v0: column.name })}
          className={cn(
            "rounded-sm p-0.5",
            active
              ? "text-primary bg-primary/10"
              : "text-muted-foreground/40 hover:text-foreground",
          )}
        >
          <Filter className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 space-y-1.5 p-2">
        <Select value={operator} onValueChange={(v) => setOperator(v as typeof operator)}>
          <SelectTrigger size="sm" className="h-7 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ops.map((op) => (
              <SelectItem key={op.value} value={op.value} className="text-xs">
                {localizedRecordField(op, "label", uiLocale)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {NO_VALUE.has(operator) ? null : (
          <Input
            size="sm"
            className="figure text-xs"
            placeholder={
              numeric ? translate("host:m_c5500a58e0c5") : translate("host:m_cda1d55c5231")
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && apply()}
          />
        )}
        <div className="flex gap-1.5">
          <Button size="sm" className="h-6 flex-1 text-[11px]" onClick={apply}>
            {" "}
            {translate("host:m_63c73c4730f4")}{" "}
          </Button>
          {active ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-[11px]"
              onClick={() => {
                setText("");
                onChange(null);
              }}
            >
              {" "}
              {translate("host:m_bce2377283c2")}{" "}
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}







function ScalarPane({ value }: { value: unknown }) {
  const { locale: uiLocale } = useLocale();

  const scalar =
    typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  const text = scalar ? String(value) : JSON.stringify(value, null, 2);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3">


      <p className="text-muted-foreground mb-1.5 text-xs">
        {" "}
        {translate("host:m_1a2040e49e8e")}
        <b>{translate("host:m_4aff6d3d618c")}</b>
        {translate("host:m_1f23705b9b7c")}{" "}
        <span className="figure">{translate("host:m_2305431ba777")}</span>{" "}
        {translate("host:m_0c1c2dade480")}{" "}
      </p>
      <pre
        className={cn(
          "figure bg-muted/40 rounded-sm p-2.5 leading-relaxed whitespace-pre-wrap",
          scalar ? "text-sm" : "text-[11px]",
        )}
      >
        {text}
      </pre>
    </div>
  );
}

function DataPane({
  page,
  offset,
  limit,
  total,
  onOffset,
  fetching,
  view,
  onView,
}: {
  page: DebugPage;
  offset: number;
  limit: number;
  total: number;
  onOffset: (next: number) => void;
  fetching: boolean;
  view: NodeView;
  onView: (next: Partial<NodeView>) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const columns = page.columns ?? [];
  const rows = page.rows ?? [];
  const last = Math.min(offset + rows.length, total);


  const toggleSort = (name: string) => {
    if (view.sort !== name) return onView({ sort: name, direction: "asc" });
    if (view.direction === "asc") return onView({ sort: name, direction: "desc" });
    return onView({ sort: "", direction: "asc" });
  };

  return (
    <>
      <ScrollArea className="min-h-0 flex-1">
        <table className="w-max min-w-full text-[11px]">
          <thead className="bg-muted/40 sticky top-0 z-10">
            <tr>

              <th className="text-muted-foreground w-12 px-2 py-1 text-right font-medium">
                {translate("host:m_1fc12f2e417b")}
              </th>
              {columns.map((column) => {
                const filter = view.filters.find((f) => f.column === column.name);
                return (
                  <th key={column.name} className="px-2 py-1 text-left font-medium">
                    <div className="flex items-center gap-1 whitespace-nowrap">
                      <button
                        type="button"
                        className="hover:text-primary flex items-center gap-1"
                        onClick={() => toggleSort(column.name)}
                        title={translate("host:m_9fad2bf364e2")}
                      >
                        <span>{localizedRecordField(column, "name", uiLocale)}</span>
                        <span className="text-muted-foreground text-[10px] font-normal">
                          {column.type}
                        </span>
                        {view.sort === column.name ? (
                          view.direction === "asc" ? (
                            <ArrowUp className="text-primary size-3" />
                          ) : (
                            <ArrowDown className="text-primary size-3" />
                          )
                        ) : (
                          <ChevronsUpDown className="text-muted-foreground/40 size-3" />
                        )}
                      </button>
                      <ColumnFilter
                        column={column}
                        value={filter}
                        onChange={(next) =>
                          onView({
                            filters: [
                              ...view.filters.filter((f) => f.column !== column.name),
                              ...(next ? [next] : []),
                            ],
                          })
                        }
                      />
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className={cn(fetching && "opacity-50")}>
            {rows.map((row, index) => (
              <tr key={offset + index} className="hover:bg-muted/40 border-t">
                <td className="figure text-muted-foreground px-2 py-1 text-right tabular-nums">
                  {offset + index + 1}
                </td>
                {columns.map((column) => (
                  <td key={column.name} className="figure px-2 py-1 whitespace-nowrap">
                    {cell((row as Record<string, unknown>)[column.name])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>

      <div className="flex h-7 shrink-0 items-center gap-2 border-t px-2">
        <span className="figure text-muted-foreground text-[10px]">
          {offset + 1}–{last} / {total}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-5 px-1.5 text-[10px]"
            disabled={offset === 0}
            onClick={() => onOffset(Math.max(0, offset - limit))}
          >
            {" "}
            {translate("host:m_c9b9ae7a6144")}{" "}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-5 px-1.5 text-[10px]"
            disabled={last >= total}
            onClick={() => onOffset(offset + limit)}
          >
            {" "}
            {translate("host:m_8a8542f69648")}{" "}
          </Button>
        </div>
      </div>
    </>
  );
}

function SchemaPane({ page }: { page: DebugPage }) {
  const { locale: uiLocale } = useLocale();

  const columns = page.columns ?? [];
  return (
    <ScrollArea className="min-h-0 flex-1">
      <p className="text-muted-foreground px-2 py-1.5 text-[11px]">
        Dataset（{columns.length} {translate("host:m_9a6b7f8b7b51")}{" "}
      </p>
      <table className="w-full text-[11px]">
        <thead className="bg-muted/40 sticky top-0">
          <tr>
            <th className="px-2 py-1 text-left font-medium">{translate("host:m_1782018cbb09")}</th>
            <th className="px-2 py-1 text-left font-medium">{translate("host:m_be71f2c0683c")}</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((column) => (
            <tr key={column.name} className="border-t">
              <td className="figure px-2 py-1">{localizedRecordField(column, "name", uiLocale)}</td>
              <td className="text-muted-foreground px-2 py-1">{column.type}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}


const STAT_ROWS: { label: string; of: (s: DebugColumnStats) => string | null | undefined }[] = [
  {
    get label() {
      return translate("host:m_b2dcdcfabb6a");
    },
    of: (s) => s.minimum,
  },
  {
    get label() {
      return translate("host:m_1e7a22820768");
    },
    of: (s) => s.maximum,
  },
  {
    get label() {
      return translate("host:m_db7538b96322");
    },
    of: (s) => s.mean,
  },
  {
    get label() {
      return translate("host:m_1961784db559");
    },
    of: (s) => s.median,
  },
  {
    get label() {
      return translate("host:m_e009c148d189");
    },
    of: (s) => s.total,
  },
  {
    get label() {
      return translate("host:m_35372df613a0");
    },
    of: (s) => s.stddev,
  },
  {
    get label() {
      return translate("host:m_3d872b191e4e");
    },
    of: (s) => String(s.nulls),
  },
  {
    get label() {
      return translate("host:m_8548b6f8787c");
    },
    of: (s) => String(s.distinct),
  },
];

function StatsPane({ stats, loading }: { stats?: DebugStats; loading: boolean }) {
  const { locale: uiLocale } = useLocale();

  if (loading) return <Note>{translate("host:m_884dbb2a206e")}</Note>;
  const columns = stats?.columns ?? [];
  if (columns.length === 0) return <Note>{translate("host:m_21f82c0b695a")}</Note>;

  return (
    <ScrollArea className="min-h-0 flex-1">
      <table className="w-max min-w-full text-[11px]">
        <thead className="bg-muted/40 sticky top-0 z-10">
          <tr>
            <th className="bg-muted/40 sticky left-0 z-20 w-16 px-2 py-1 text-left font-medium">
              {" "}
              {translate("host:m_b87e67c7dae0")}{" "}
            </th>
            {columns.map((column) => (
              <th
                key={column.name}
                className="min-w-32 px-2 py-1 text-left font-medium whitespace-nowrap"
              >
                {localizedRecordField(column, "name", uiLocale)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {STAT_ROWS.map((row, index) => (
            <tr key={index} className="border-t">
              <th className="bg-background text-muted-foreground sticky left-0 px-2 py-1 text-left font-normal">
                {localizedRecordField(row, "label", uiLocale)}
              </th>
              {columns.map((column) => (
                <td key={column.name} className="figure px-2 py-1 whitespace-nowrap">


                  {row.of(column) ?? ""}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t align-top">
            <th className="bg-background text-muted-foreground sticky left-0 px-2 py-1 text-left font-normal">
              Top 5
            </th>
            {columns.map((column) => (
              <td key={column.name} className="px-2 py-1">
                <div className="space-y-0.5">
                  {(column.top ?? []).map((item) => (
                    <div key={item.value} className="flex items-center gap-1.5">
                      <span className="bg-muted figure max-w-40 truncate rounded-sm px-1 text-[10px]">
                        {item.value}
                      </span>
                      <span className="figure text-muted-foreground ml-auto text-[10px]">
                        {item.share}%
                      </span>
                    </div>
                  ))}
                </div>
              </td>
            ))}
          </tr>
        </tbody>
      </table>




      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
