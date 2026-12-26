"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useMemo, useState } from "react";
import { ChevronsUpDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConditionRows, SortRows } from "@/components/flow/column-fields";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ColumnCondition, SelectPlan, SortColumn, TableRef } from "@/lib/contracts.gen";
import { useCompiledSelect, useConnectionTables, useTableDetail } from "@/lib/hooks";
import { cn } from "@/lib/utils";

type Config = Record<string, unknown>;











export function TableQueryFields({
  connectionId,
  config,
  patch,
  onUseSql,
}: {
  connectionId: string;
  config: Config;
  patch: (part: Config) => void;

  onUseSql: (sql: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const schema = String(config.schema_name ?? "");
  const table = String(config.table ?? "");
  const columnMode = String(config.column_mode ?? "all") as SelectPlan["column_mode"];
  const columns = (config.columns ?? []) as string[];
  const filters = (config.filters ?? []) as ColumnCondition[];
  const orderBy = (config.order_by ?? []) as SortColumn[];
  const [picking, setPicking] = useState(false);

  const tables = useConnectionTables(connectionId || null, schema);

  const detail = useTableDetail(connectionId || null, table || null, schema, { sample: false });
  const known = useMemo(() => (detail.data?.columns ?? []).map((c) => c.name), [detail.data]);

  const plan: SelectPlan | null = table
    ? {
        schema_name: schema,
        table,
        column_mode: columnMode,
        columns,
        known_columns: known,
        filters,
        order_by: orderBy,
        offset: Number(config.offset ?? 0),
        limit: Number(config.max_rows ?? 200000),
      }
    : null;
  const compiled = useCompiledSelect(connectionId || null, plan);

  return (
    <>
      <Field>
        <FieldLabel>{translate("host:m_187288e87023")}</FieldLabel>





        <Popover open={picking} onOpenChange={setPicking}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              role="combobox"
              className="h-8 w-full justify-between font-normal"
              disabled={!connectionId}
            >
              <span className={cn("figure truncate", !table && "text-muted-foreground")}>
                {table ||
                  (tables.isLoading
                    ? translate("host:m_346ff60e6c7c")
                    : translate("host:m_d1add5027c90"))}
              </span>
              <ChevronsUpDown className="text-muted-foreground size-3.5 shrink-0" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0">
            <Command>

              <CommandInput placeholder={translate("host:m_d2d91722edb4")} />
              <CommandList>
                <CommandEmpty>{translate("host:m_4034e355eb62")}</CommandEmpty>
                {(tables.data ?? []).map((item: TableRef) => (
                  <CommandItem
                    key={`${item.schema_name}.${item.name}`}
                    value={item.name}
                    className="figure"
                    onSelect={() => {

                      patch({ table: item.name, schema_name: item.schema_name ?? "", columns: [] });
                      setPicking(false);
                    }}
                  >
                    <span className="truncate">{localizedRecordField(item, "name", uiLocale)}</span>
                    <span className="text-muted-foreground ml-auto text-[10px]">{item.kind}</span>
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {tables.isError ? (
          <FieldDescription className="text-destructive">
            {" "}
            {translate("host:m_9fadccf0fe20")}
            {String((tables.error as Error)?.message ?? tables.error)}
          </FieldDescription>
        ) : (
          <FieldDescription>
            {" "}
            {translate("host:m_9433bc0e873f")}
            {schema ? `（${schema}）` : ""}
            {translate("host:m_43487fa540a0")}{" "}
          </FieldDescription>
        )}
      </Field>

      <Field>
        <FieldLabel>{translate("host:m_699f3d3da1ef")}</FieldLabel>
        <div className="flex gap-1">
          {(
            [
              ["all", translate("host:m_17185ff041de")],
              ["include", translate("host:m_6f0cb685c6b5")],
              ["exclude", translate("host:m_6f53f1fac7a5")],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={columnMode === value ? "default" : "outline"}
              className="h-7 flex-1 text-xs"
              onClick={() => patch({ column_mode: value, columns: [] })}
            >
              {label}
            </Button>
          ))}
        </div>
        {columnMode !== "all" ? (
          <div className="mt-1 flex flex-wrap gap-1 rounded-sm border p-1.5">
            {known.length === 0 ? (
              <span className="text-muted-foreground text-[11px]">
                {table ? translate("host:m_c3526e460682") : translate("host:m_a774a4b8eac0")}
              </span>
            ) : (
              known.map((name) => {
                const on = columns.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() =>
                      patch({
                        columns: on ? columns.filter((c) => c !== name) : [...columns, name],
                      })
                    }
                    className={cn(
                      "figure rounded-sm border px-1.5 py-0.5 text-[10px]",
                      on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground",
                    )}
                  >
                    {name}
                  </button>
                );
              })
            )}
          </div>
        ) : null}
        {columnMode === "exclude" && known.length === 0 ? (
          <FieldDescription> {translate("host:m_d588f8476d61")} </FieldDescription>
        ) : null}
      </Field>

      <Field>
        <FieldLabel>{translate("host:m_9cb5e2a94ed5")}</FieldLabel>
        <ConditionRows known={known} value={filters} onChange={(v) => patch({ filters: v })} />
        <FieldDescription>{translate("host:m_1bab9e63b078")}</FieldDescription>
      </Field>

      <Field>
        <FieldLabel>{translate("host:m_a96c9a854190")}</FieldLabel>
        <SortRows known={known} value={orderBy} onChange={(v) => patch({ order_by: v })} />
      </Field>

      <Field orientation="horizontal">
        <FieldLabel htmlFor="n-offset">{translate("host:m_adcb4c0d3d85")}</FieldLabel>
        <Input
          id="n-offset"
          type="number"
          className="figure w-24"
          value={String(config.offset ?? 0)}
          onChange={(e) => patch({ offset: Number(e.target.value) || 0 })}
        />
        <span className="text-muted-foreground text-xs">{translate("host:m_4cc7b00050cb")}</span>
      </Field>
      {Number(config.offset ?? 0) > 0 && orderBy.length === 0 ? (
        <FieldDescription className="text-destructive -mt-2">
          {" "}
          {translate("host:m_71bc64441186")}{" "}
        </FieldDescription>
      ) : null}

      <Field>
        <FieldLabel>{translate("host:m_c3dff4cd2651")}</FieldLabel>
        <pre className="figure bg-muted/40 max-h-32 overflow-auto rounded-sm p-2 text-[10px] leading-relaxed whitespace-pre-wrap">
          {compiled.isError
            ? String((compiled.error as Error)?.message ?? compiled.error)
            : (compiled.data?.sql ??
              (table ? translate("host:m_a70cbad28147") : translate("host:m_a774a4b8eac0")))}
        </pre>
        <FieldDescription>
          {" "}
          {translate("host:m_f5f1e5f19d7f")}{" "}
          {compiled.data?.sql ? (
            <Button
              variant="link"
              className="h-auto p-0 pl-1 text-xs"
              onClick={() => onUseSql(compiled.data!.sql)}
            >
              {" "}
              {translate("host:m_cead0ffbac6a")}{" "}
            </Button>
          ) : null}
        </FieldDescription>
      </Field>
    </>
  );
}
