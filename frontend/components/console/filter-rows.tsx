"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { X } from "lucide-react";
import { Plus } from "@/components/icons/animated";

import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DimensionDescription } from "@/lib/contracts.gen";
import type { QueryFilterOperator as Op } from "@/lib/native-query";


const OPS: { value: Op; label: string; needsValue: boolean }[] = [
  {
    value: "eq",
    get label() {
      return translate("host:m_4bc69a0562ff");
    },
    needsValue: true,
  },
  {
    value: "ne",
    get label() {
      return translate("host:m_9678e3a7cb3c");
    },
    needsValue: true,
  },
  {
    value: "in",
    get label() {
      return translate("host:m_5fe3289634be");
    },
    needsValue: true,
  },
  {
    value: "not_in",
    get label() {
      return translate("host:m_1aef93877d16");
    },
    needsValue: true,
  },
  {
    value: "gt",
    get label() {
      return translate("host:m_b4614ab230a5");
    },
    needsValue: true,
  },
  {
    value: "gte",
    get label() {
      return translate("host:m_e1feef07d1b8");
    },
    needsValue: true,
  },
  {
    value: "lt",
    get label() {
      return translate("host:m_a39accd3595f");
    },
    needsValue: true,
  },
  {
    value: "lte",
    get label() {
      return translate("host:m_035d78382d6f");
    },
    needsValue: true,
  },
  {
    value: "between",
    get label() {
      return translate("host:m_dd5b31a5fbbc");
    },
    needsValue: true,
  },
  {
    value: "like",
    get label() {
      return translate("host:m_107319b8b39d");
    },
    needsValue: true,
  },
  {
    value: "is_null",
    get label() {
      return translate("host:m_6f0db35f5cdb");
    },
    needsValue: false,
  },
  {
    value: "not_null",
    get label() {
      return translate("host:m_1a160efcb337");
    },
    needsValue: false,
  },
];

export function opNeedsValue(op: Op): boolean {
  return OPS.find((candidate) => candidate.value === op)?.needsValue ?? true;
}


export function coerceValue(op: Op, raw: string): unknown {
  if (!opNeedsValue(op)) return null;
  if (op === "in" || op === "not_in" || op === "between") {
    return raw
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return raw;
}

export interface DraftFilter {
  field: string;
  op: Op;
  raw: string;
}

interface FilterRowsProps {
  dimensions: DimensionDescription[];
  value: DraftFilter[];
  onChange: (next: DraftFilter[]) => void;
}

export function FilterRows({ dimensions, value, onChange }: FilterRowsProps) {
  const { locale: uiLocale } = useLocale();

  const update = (index: number, patch: Partial<DraftFilter>) => {
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  return (
    <FieldGroup className="gap-3">
      {value.map((row, index) => (
        <Field key={index} className="gap-2">
          <div className="flex items-center gap-1.5">
            <Select value={row.field} onValueChange={(field) => update(index, { field })}>
              <SelectTrigger size="sm" className="flex-1">
                <SelectValue placeholder={translate("host:m_49ecd0e342d6")} />
              </SelectTrigger>
              <SelectContent>
                {dimensions.map((dimension) => (
                  <SelectItem key={dimension.name} value={dimension.name}>
                    {dimension.label || dimension.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground size-8 shrink-0"
              aria-label={translate("host:m_ece5d20533a4")}
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            >
              <X />
            </Button>
          </div>

          <div className="flex items-center gap-1.5">
            <Select value={row.op} onValueChange={(op) => update(index, { op: op as Op })}>
              <SelectTrigger size="sm" className="w-[45%]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OPS.map((op) => (
                  <SelectItem key={op.value} value={op.value}>
                    {localizedRecordField(op, "label", uiLocale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {opNeedsValue(row.op) ? (
              <Input
                className="h-8 flex-1"
                value={row.raw}
                placeholder={translate("host:m_cda1d55c5231")}
                onChange={(event) => update(index, { raw: event.target.value })}
              />
            ) : null}
          </div>
        </Field>
      ))}

      <Button
        variant="outline"
        size="sm"
        className="w-full"
        disabled={dimensions.length === 0}
        onClick={() =>
          onChange([...value, { field: dimensions[0]?.name ?? "", op: "eq", raw: "" }])
        }
      >
        <Plus /> {translate("host:m_e7cc5bad7852")}{" "}
      </Button>
      {value.length === 0 ? (
        <FieldLabel className="text-muted-foreground text-xs font-normal">
          {" "}
          {translate("host:m_3cb14b8c8896")}{" "}
        </FieldLabel>
      ) : null}
    </FieldGroup>
  );
}
