"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Table2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { formatCell } from "@/lib/format";
import { api } from "@/lib/api";
import { tableSampleUrl } from "@/lib/sql/table-sample";
import type { SqlResult, TableDetail } from "@/lib/contracts.gen";

export type PreviewColumn = { name: string; type: string; label?: string; description?: string };
export type ColumnPreviewData = {
  columns: PreviewColumn[];
  rows: Record<string, unknown>[];
  sampleError?: string;
};


const SIZE_KEY = "shuzi.sql.column-preview.size";
const DEFAULT_SIZE = { width: 560, height: 400 };

function savedSize(): { width: number; height: number } {
  try {
    const saved = JSON.parse(window.localStorage.getItem(SIZE_KEY) ?? "null");
    if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) return saved;
  } catch {

  }
  return DEFAULT_SIZE;
}

export async function loadSqlTableSample(
  name: string,
  version: string | null = null,
  database: string | null = null,
): Promise<ColumnPreviewData> {
  const result = await api.get<SqlResult>(tableSampleUrl(name, version, database));
  return {
    columns: result.columns,
    rows: result.rows.map((row) =>
      Object.fromEntries(result.columns.map((column, index) => [column.name, row[index]])),
    ),
  };
}

export async function loadConnectionTable(
  connectionId: string,
  name: string,
  schema: string,

  base = `/connections/${connectionId}`,
): Promise<ColumnPreviewData> {
  const suffix = schema ? `?schema=${encodeURIComponent(schema)}` : "";
  const detail = await api.get<TableDetail>(`${base}/tables/${encodeURIComponent(name)}${suffix}`);
  return {
    columns: (detail.columns ?? []).map((column) => ({ ...column, description: column.comment })),
    rows: detail.sample ?? [],
    sampleError: detail.sample_error || undefined,
  };
}

export function ColumnPreview({
  name,
  label,
  source,
  columns,
  sampleNote,
  closeOnSelect = false,
  queryKey,
  load,
  children,
}: {
  name: string;

  label?: string;
  source?: string;
  columns?: PreviewColumn[];
  sampleNote?: string;
  closeOnSelect?: boolean;
  queryKey: readonly unknown[];
  load: () => Promise<ColumnPreviewData>;
  children: React.ReactElement;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [size, setSize] = useState(DEFAULT_SIZE);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);


  const pinned = useRef(false);
  const detail = useQuery({
    queryKey,
    queryFn: load,
    enabled: open,
    staleTime: 60_000,
    retry: false,
  });
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  };
  const scheduleClose = () => {
    cancelClose();
    if (pinned.current) return;
    closeTimer.current = setTimeout(() => setOpen(false), 180);
  };
  const show = () => {
    if (!open) setSize(savedSize());
    setOpen(true);
  };
  const all = (detail.data?.columns ?? columns ?? []).map((column) => ({
    ...column,
    ...columns?.find((declared) => declared.name === column.name),
  }));
  const shown = all.filter((column) =>
    `${column.name} ${column.label ?? ""} ${column.description ?? ""}`
      .toLocaleLowerCase()
      .includes(filter.trim().toLocaleLowerCase()),
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) show();
        else {
          setOpen(false);
          setFilter("");
          pinned.current = false;
        }
      }}
    >
      <PopoverTrigger asChild>
        <span
          className="block min-w-0"
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") {
              cancelClose();
              show();
            }
          }}
          onPointerLeave={scheduleClose}
          onFocusCapture={() => {
            if (closeOnSelect) show();
          }}
          onClick={() => {
            if (closeOnSelect) setTimeout(() => setOpen(false), 0);
          }}
        >
          {children}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        collisionPadding={12}

        className="max-h-[calc(100vh-1.5rem)] min-h-48 max-w-[calc(100vw-1.5rem)] min-w-80 resize gap-0 overflow-hidden p-0"
        style={{ width: size.width, height: size.height }}
        data-testid="column-preview"
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose}
        onPointerDown={() => {
          pinned.current = true;
          cancelClose();
        }}
        onPointerUp={(event) => {
          const box = event.currentTarget;
          const next = { width: box.offsetWidth, height: box.offsetHeight };
          if (next.width === size.width && next.height === size.height) return;
          setSize(next);
          try {
            window.localStorage.setItem(SIZE_KEY, JSON.stringify(next));
          } catch {

          }
        }}
        onEscapeKeyDown={() => setOpen(false)}

        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="flex items-center gap-1.5 border-b px-2.5 py-1">
          <Table2 className="text-muted-foreground size-3.5 shrink-0" />
          <strong className="figure min-w-0 truncate text-xs">{name}</strong>
          {label && label !== name && <span className="min-w-0 truncate text-xs">{label}</span>}
          {source && <span className="text-muted-foreground truncate text-[11px]">{source}</span>}
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto size-6 shrink-0"
            aria-label={translate("host:m_7241014ff819")}
            onClick={() => setOpen(false)}
          >
            <X />
          </Button>
        </div>
        <div className="px-2 py-1.5">
          <Input
            className="h-7 text-xs"
            aria-label={translate("host:m_81961290be7d", { v0: name })}
            placeholder={translate("host:m_98f93b5ef502")}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>
        {detail.isLoading && (
          <p className="text-muted-foreground flex items-center gap-2 px-2.5 pb-1.5 text-[11px]">
            <Spinner /> {translate("host:m_c8929cbf9b44")}{" "}
          </p>
        )}
        {detail.isError && (
          <p className="text-destructive px-2.5 pb-1.5 text-[11px]">
            {translate("host:m_31e5543cf320")}
          </p>
        )}
        {!detail.isError && detail.data?.sampleError && (
          <p
            className="text-destructive line-clamp-3 px-2.5 pb-1.5 text-[11px]"
            title={detail.data.sampleError}
          >
            {translate("host:m_31e5543cf320")} {detail.data.sampleError}
          </p>
        )}
        <div className="min-h-0 flex-1 overflow-auto border-t">
          <table className="w-full table-fixed border-collapse text-[11px] leading-4">
            <thead className="bg-muted sticky top-0 z-10 text-left">
              <tr>
                <th className="w-[30%] px-2 py-1">
                  {translate("host:m_62b62cab202d")}
                  {shown.length}）
                </th>
                <th className="w-[12%] px-2 py-1">{translate("host:m_ba40014ff496")}</th>
                <th className="w-[22%] px-2 py-1">{translate("host:m_daede9881787")}</th>
                <th className="w-[18%] px-2 py-1">{translate("host:m_494334123c0f")}</th>
                <th className="w-[18%] px-2 py-1">{translate("host:m_04ba8a83695d")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((column) => (
                <tr key={column.name} className="hover:bg-accent/50 border-t">
                  <td className="px-2 py-1 align-top break-all">
                    <span className="figure font-medium">
                      {localizedRecordField(column, "name", uiLocale)}
                    </span>
                    {column.label && column.label !== column.name && (
                      <span className="text-muted-foreground ml-1.5">
                        {localizedRecordField(column, "label", uiLocale)}
                      </span>
                    )}
                  </td>
                  <td className="text-muted-foreground px-2 py-1 align-top break-all">
                    {column.type}
                  </td>
                  <td className="px-2 py-1 align-top break-words">{column.description || "—"}</td>
                  {[0, 1].map((index) => {
                    const value = detail.data?.rows[index]?.[column.name];
                    return (
                      <td
                        key={index}
                        className="figure truncate px-2 py-1 align-top"
                        title={String(value ?? "")}
                      >
                        {value == null ? "—" : formatCell(value, column.type)}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-muted-foreground p-3 text-center">
                    {" "}
                    {translate("host:m_16db2a446afe")}{" "}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-muted-foreground border-t px-2.5 py-1 text-[10px]">
          {sampleNote ?? translate("host:m_899cdc6b27c8")}
        </p>
      </PopoverContent>
    </Popover>
  );
}
