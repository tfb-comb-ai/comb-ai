"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { ArrowLeft, ChevronsUpDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DatasetColumn } from "@/lib/contracts.gen";
import { t } from "@/lib/model-editor-text";
import { IDENTIFIER, type NativeObject } from "@/lib/semantic-model";
import { AGGREGATION_LABEL, newMeasure, type Aggregation } from "@/lib/semantic-members";

type Kind = Aggregation | "number";
const KINDS: Kind[] = ["count", "count_distinct", "sum", "avg", "min", "max", "number"];
const NUMERIC = new Set<DatasetColumn["type"]>(["decimal", "integer"]);
const ORDERED = new Set<DatasetColumn["type"]>(["decimal", "integer", "date", "timestamp"]);


function fits(kind: Kind, column: DatasetColumn): boolean {
  if (kind === "sum" || kind === "avg") return NUMERIC.has(column.type);
  if (kind === "min" || kind === "max") return ORDERED.has(column.type);
  return kind !== "number";
}





export function MeasureCreator({
  columns,
  taken,
  disabled,
  onCreate,
  onCancel,
}: {
  columns: DatasetColumn[];

  taken: ReadonlySet<string>;
  disabled: boolean;
  onCreate: (measure: NativeObject) => void;
  onCancel: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [kind, setKind] = useState<Kind>(() =>
    columns.some((c) => NUMERIC.has(c.type)) ? "sum" : "count",
  );
  const [column, setColumn] = useState("");
  const [picking, setPicking] = useState(false);

  const [name, setName] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const eligible = columns.filter((c) => fits(kind, c));
  const picked = eligible.find((c) => c.column === column);
  const auto = newMeasure({
    type: kind,
    column: picked?.column,
    label: picked?.label || picked?.description,
    taken,
  });
  const finalName = name ?? String(auto.name);
  const finalTitle = title ?? String(auto.title ?? "");
  const needsColumn = kind !== "count" && kind !== "number";
  const nameError = !IDENTIFIER.test(finalName)
    ? translate("host:m_d2fc7b4cb788")
    : taken.has(finalName)
      ? translate("host:m_03658a2b080e", { v0: translate("host:m_105181cf0135"), v1: finalName })
      : "";
  const label = (kind: Kind) =>
    kind === "number" ? t.customExpression() : AGGREGATION_LABEL[kind]();
  return (
    <section aria-label={t.newMeasure()} className="flex flex-col gap-3 text-sm">
      <div className="flex items-center gap-1.5">
        <Button variant="ghost" size="icon-xs" aria-label={t.backToList()} onClick={onCancel}>
          <ArrowLeft />
        </Button>
        <strong>{t.newMeasure()}</strong>
      </div>
      <Field className="gap-1">
        <FieldLabel className="text-xs">{t.aggregation()}</FieldLabel>
        <Select value={kind} onValueChange={(value) => setKind(value as Kind)}>
          <SelectTrigger size="sm" className="text-xs" aria-label={t.aggregation()}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KINDS.map((value) => (
              <SelectItem key={value} value={value}>
                {label(value)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {kind === "number" ? (
        <p className="text-muted-foreground text-xs">{t.customHint()}</p>
      ) : (
        <Field className="gap-1">
          <FieldLabel className="text-xs">{t.column()}</FieldLabel>
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                aria-label={t.pickColumn()}
                className="justify-between font-normal"
              >
                <span className="truncate font-mono text-xs">
                  {picked ? picked.column : t.pickColumn()}
                </span>
                <ChevronsUpDown className="opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 p-0">
              <Command>
                <CommandInput placeholder={t.searchColumns()} />
                <CommandList>
                  <CommandEmpty>{t.noColumns()}</CommandEmpty>
                  {eligible.map((c) => (
                    <CommandItem
                      key={c.column}

                      value={[c.column, c.label, c.description].filter(Boolean).join(" ")}
                      onSelect={() => {
                        setColumn(c.column);
                        setPicking(false);
                      }}
                    >
                      <span className="font-mono text-xs">{c.column}</span>
                      <span className="text-muted-foreground text-[11px]">{c.type}</span>
                      {c.description || c.label ? (
                        <span className="text-muted-foreground min-w-0 truncate text-[11px]">
                          {c.description || c.label}
                        </span>
                      ) : null}
                    </CommandItem>
                  ))}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
          {kind === "count" ? (
            <p className="text-muted-foreground text-[11px]">{t.countRowsHint()}</p>
          ) : null}
        </Field>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field className="gap-1">
          <FieldLabel className="text-xs">
            {translate("host:m_729eed499928", { v0: translate("host:m_105181cf0135") })}
          </FieldLabel>
          <Input
            size="sm"
            className="h-7 font-mono"
            aria-label={translate("host:m_729eed499928", { v0: translate("host:m_105181cf0135") })}
            aria-invalid={!!nameError || undefined}
            value={finalName}
            onChange={(e) => setName(e.target.value.trim())}
          />
        </Field>
        <Field className="gap-1">
          <FieldLabel className="text-xs">{translate("host:m_4587cc06a981")}</FieldLabel>
          <Input
            size="sm"
            className="h-7"
            aria-label={translate("host:m_4587cc06a981")}
            value={finalTitle}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
      </div>
      {nameError ? <p className="text-destructive text-xs">{nameError}</p> : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={disabled || !!nameError || (needsColumn && !picked)}
          onClick={() => {
            const { title: _auto, ...rest } = auto;
            onCreate({ ...rest, name: finalName, ...(finalTitle ? { title: finalTitle } : {}) });
          }}
        >
          {translate("host:m_7a8a11ead507")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {translate("host:m_2cd0f3be8738")}
        </Button>
      </div>
    </section>
  );
}
