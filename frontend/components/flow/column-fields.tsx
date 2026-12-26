"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { Plus, Trash2 } from "@/components/icons/animated";

import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ColumnCondition, SortColumn } from "@/lib/contracts.gen";










export const OPS: { value: NonNullable<ColumnCondition["operator"]>; label: string }[] = [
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
    value: "like",
    get label() {
      return translate("host:m_107319b8b39d");
    },
  },
  {
    value: "in",
    get label() {
      return translate("host:m_541d9758ac8d");
    },
  },
  {
    value: "not_in",
    get label() {
      return translate("host:m_346b5503cd87");
    },
  },
  {
    value: "between",
    get label() {
      return translate("host:m_2805cdf0df59");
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


export const NO_VALUE = new Set(["is_null", "not_null"]);

export const MULTI = new Set(["in", "not_in", "between"]);


export function ColumnPicker({
  known,
  value,
  onChange,
  className = "w-36",
}: {
  known: string[];
  value: string;
  onChange: (next: string) => void;
  className?: string;
}) {
  const { locale: uiLocale } = useLocale();

  const [manual, setManual] = useState(false);
  if (known.length === 0 || manual) {
    return (
      <Input
        className={`figure h-8 shrink-0 text-xs ${className}`}
        placeholder={translate("host:m_1782018cbb09")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <Select
      value={value || undefined}
      onValueChange={(v) => (v === "__manual__" ? setManual(true) : onChange(v))}
    >
      <SelectTrigger size="sm" className={`h-8 shrink-0 ${className}`}>
        <SelectValue placeholder={translate("host:m_c06d21404eee")} />
      </SelectTrigger>
      <SelectContent>
        {known.map((name) => (
          <SelectItem key={name} value={name} className="figure text-xs">
            {name}
          </SelectItem>
        ))}
        <SelectItem value="__manual__" className="text-muted-foreground text-xs">
          {" "}
          {translate("host:m_c9a7ed81ba5c")}{" "}
        </SelectItem>
      </SelectContent>
    </Select>
  );
}


export function ColumnList({
  known,
  value,
  onChange,
  addLabel = translate("host:m_143eb0bfdf5f"),
}: {
  known: string[];
  value: string[];
  onChange: (next: string[]) => void;
  addLabel?: string;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="space-y-1.5">
      {value.map((column, index) => (
        <div key={index} className="flex items-center gap-1.5">
          <ColumnPicker
            known={known}
            value={column}
            className="min-w-0 flex-1"
            onChange={(next) => onChange(value.map((c, i) => (i === index ? next : c)))}
          />
          <RemoveButton
            label={translate("host:m_e9f365447d8b")}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          />
        </div>
      ))}
      <AddButton label={addLabel} onClick={() => onChange([...value, ""])} />
    </div>
  );
}


export function ConditionRows({
  known,
  value,
  onChange,
}: {
  known: string[];
  value: ColumnCondition[];
  onChange: (next: ColumnCondition[]) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const patchAt = (index: number, part: Partial<ColumnCondition>) =>
    onChange(value.map((f, i) => (i === index ? { ...f, ...part } : f)));

  return (
    <div className="space-y-1.5">
      {value.map((item, index) => {
        const operator = item.operator ?? "eq";
        return (
          <div key={index} className="flex flex-wrap items-center gap-1.5">
            <ColumnPicker
              known={known}
              value={item.column}
              className="min-w-28 flex-1"
              onChange={(column) => patchAt(index, { column })}
            />
            <Select
              value={operator}
              onValueChange={(v) => patchAt(index, { operator: v as ColumnCondition["operator"] })}
            >
              <SelectTrigger size="sm" className="h-8 w-24 shrink-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OPS.map((op) => (
                  <SelectItem key={op.value} value={op.value} className="text-xs">
                    {localizedRecordField(op, "label", uiLocale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {NO_VALUE.has(operator) ? null : (
              <Input
                className="figure h-8 min-w-28 flex-1 text-xs"
                placeholder={
                  MULTI.has(operator)
                    ? translate("host:m_1b8cfe9b4ec6")
                    : translate("host:m_6040aebdc0e0")
                }
                value={(item.values ?? []).join(",")}
                onChange={(e) =>
                  patchAt(index, {
                    values: MULTI.has(operator)
                      ? e.target.value.split(",").map((v) => v.trim())
                      : [e.target.value],
                  })
                }
              />
            )}
            <RemoveButton
              label={translate("host:m_96d7b159d24e")}
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            />
          </div>
        );
      })}
      <AddButton
        label={translate("host:m_236878c0b380")}
        onClick={() => onChange([...value, { column: "", operator: "eq", values: [""] }])}
      />
    </div>
  );
}


export function SortRows({
  known,
  value,
  onChange,
}: {
  known: string[];
  value: SortColumn[];
  onChange: (next: SortColumn[]) => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="space-y-1.5">
      {value.map((item, index) => (
        <div key={index} className="flex flex-wrap items-center gap-1.5">
          <ColumnPicker
            known={known}
            value={item.column}
            className="min-w-28 flex-1"
            onChange={(column) =>
              onChange(value.map((o, i) => (i === index ? { ...o, column } : o)))
            }
          />
          <Select
            value={item.direction ?? "asc"}
            onValueChange={(v) =>
              onChange(
                value.map((o, i) =>
                  i === index ? { ...o, direction: v as SortColumn["direction"] } : o,
                ),
              )
            }
          >
            <SelectTrigger size="sm" className="h-8 w-20 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="asc">{translate("host:m_ca715c0d8d83")}</SelectItem>
              <SelectItem value="desc">{translate("host:m_4b77c3546823")}</SelectItem>
            </SelectContent>
          </Select>
          <RemoveButton
            label={translate("host:m_1de80c84fa91")}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          />
        </div>
      ))}
      <AddButton
        label={translate("host:m_bc2be911a7d0")}
        onClick={() => onChange([...value, { column: "", direction: "asc" }])}
      />
    </div>
  );
}

export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  const { locale: uiLocale } = useLocale();

  return (
    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onClick}>
      <Plus />
      {label}
    </Button>
  );
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  const { locale: uiLocale } = useLocale();

  return (
    <Button
      variant="ghost"
      size="icon"
      className="text-muted-foreground hover:text-destructive size-8 shrink-0"
      aria-label={label}
      onClick={onClick}
    >
      <Trash2 />
    </Button>
  );
}


export function UnknownColumnsHint({ known }: { known: string[] }) {
  const { locale: uiLocale } = useLocale();

  if (known.length > 0) return null;
  return <FieldDescription> {translate("host:m_bcc4823b6012")} </FieldDescription>;
}
