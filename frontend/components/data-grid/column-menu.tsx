"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useRef, useState } from "react";
import { ArrowDownAZ, ArrowUpAZ, Filter, FilterX, ListRestart, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  isPicked,
  pickedCondition,
  pickedFrom,
  togglePicked,
  type Picked,
} from "@/lib/column-pick";
import type { ColumnCondition } from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";








const TEXT_OPS = [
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
] as const;
const NUMBER_OPS = [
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
  {
    value: "gte",
    get label() {
      return translate("host:m_e1feef07d1b8");
    },
  },
  {
    value: "lt",
    get label() {
      return translate("host:m_a39accd3595f");
    },
  },
  {
    value: "lte",
    get label() {
      return translate("host:m_035d78382d6f");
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
] as const;
const DATE_OPS = [
  {
    value: "eq",
    get label() {
      return translate("host:m_4bc69a0562ff");
    },
  },
  {
    value: "gte",
    get label() {
      return translate("host:m_20e88f66687e");
    },
  },
  {
    value: "lte",
    get label() {
      return translate("host:m_10981edc118a");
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
] as const;
const BOOL_OPS = [
  {
    value: "eq",
    get label() {
      return translate("host:m_4bc69a0562ff");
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
] as const;

const NO_VALUE = new Set(["is_null", "not_null"]);
const TWO_VALUES = new Set(["between"]);

export type ColumnKind = "text" | "number" | "date" | "boolean";


export function columnKind(type: string | undefined): ColumnKind {
  if (type === "integer" || type === "decimal" || type === "float") return "number";
  if (type === "date" || type === "timestamp" || type === "time") return "date";
  if (type === "boolean") return "boolean";
  return "text";
}

const OPS = { text: TEXT_OPS, number: NUMBER_OPS, date: DATE_OPS, boolean: BOOL_OPS };
const KIND_LABEL = {
  get text() {
    return translate("host:m_b6e7d3f5426a");
  },
  get number() {
    return translate("host:m_2523b20a9804");
  },
  get date() {
    return translate("host:m_209b23dcf854");
  },
  get boolean() {
    return translate("host:m_cd187c41ee93");
  },
};

export interface ColumnValues {
  values: string[];

  distinct: number | null;
  truncated: boolean;
}











export function ColumnMenu({
  column,
  type,
  sorted,
  value,
  loadValues,
  onSort,
  onChange,
  onClearAll,
}: {
  column: string;
  type?: string;
  sorted?: "asc" | "desc" | null;
  value?: ColumnCondition;

  loadValues: (search: string) => Promise<ColumnValues>;
  onSort: (direction: "asc" | "desc" | null) => void;
  onChange: (next: ColumnCondition | null) => void;
  onClearAll: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const kind = columnKind(type);
  const ops = OPS[kind];
  const [operator, setOperator] = useState<ColumnCondition["operator"]>(
    value?.operator ?? (kind === "text" ? "like" : "eq"),
  );
  const [first, setFirst] = useState(value?.values?.[0] ?? "");
  const [second, setSecond] = useState(value?.values?.[1] ?? "");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Picked>(() => pickedFrom(value));
  const [list, setList] = useState<ColumnValues | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const active = Boolean(value);


  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function load(next: string) {
    const id = ++latest.current;
    setLoading(true);
    setLoadError("");
    try {
      const found = await loadValues(next);
      if (id === latest.current) setList(found);
    } catch (error) {
      if (id === latest.current)
        setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }
  function refresh(next: string) {
    setSearch(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(next), 300);
  }

  const chosen = picked.mode === "all" ? [] : picked.values;
  const shown = list
    ? [
        ...chosen.filter(
          (item) =>
            !list.values.includes(item) && item.toLowerCase().includes(search.toLowerCase()),
        ),
        ...list.values,
      ]
    : [];

  const applyCondition = () => {
    if (NO_VALUE.has(operator ?? "")) return onChange({ column, operator, values: [] });
    if (!first.trim()) return onChange(null);
    const values = TWO_VALUES.has(operator ?? "") ? [first, second] : [first];
    onChange({ column, operator, values });
  };

  return (
    <Popover
      onOpenChange={(open) => {

        if (open) void load(search);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={translate("host:m_d63518fc0af8", { v0: column })}
          className={cn(
            "shrink-0 rounded-sm p-0.5",
            active
              ? "text-primary bg-primary/10"
              : "text-muted-foreground/40 hover:text-foreground",
          )}
        >
          <Filter className="size-3" />
        </button>
      </PopoverTrigger>




      <PopoverContent
        align="start"
        collisionPadding={8}
        className="flex max-h-[min(var(--radix-popover-content-available-height),32rem)] w-72 flex-col gap-2 overflow-hidden p-2 text-[11px]"
      >
        <div className="grid shrink-0 grid-cols-2">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 justify-start text-[11px]"
            onClick={() => onSort("asc")}
          >
            <ArrowUpAZ /> {translate("host:m_bfc89d0fbbeb")}{" "}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 justify-start text-[11px]"
            onClick={() => onSort("desc")}
          >
            <ArrowDownAZ /> {translate("host:m_9c1cb65b992f")}{" "}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 justify-start text-[11px]"
            disabled={!sorted}
            onClick={() => onSort(null)}
          >
            <ListRestart /> {translate("host:m_cdf8bcd4bfe2")}{" "}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 justify-start text-[11px]"
            disabled={!active}
            onClick={() => onChange(null)}
          >
            <FilterX /> {translate("host:m_84ace8ef8da7")}{" "}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 justify-start text-[11px]"
            onClick={onClearAll}
          >
            <FilterX /> {translate("host:m_76601949c736")}{" "}
          </Button>
        </div>

        <div className="flex shrink-0 flex-col gap-1.5 border-t pt-2">
          <p className="text-muted-foreground text-[11px] font-medium">{KIND_LABEL[kind]}</p>
          <Select
            value={operator}
            onValueChange={(v) => setOperator(v as ColumnCondition["operator"])}
          >
            <SelectTrigger size="sm" className="h-6 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ops.map((op) => (
                <SelectItem key={op.value} value={op.value} className="text-[11px]">
                  {localizedRecordField(op, "label", uiLocale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {NO_VALUE.has(operator ?? "") ? null : (
            <div className="flex items-center gap-1">
              <Input
                size="sm"
                className="figure text-[11px]"
                type={kind === "date" ? "date" : "text"}
                placeholder={
                  kind === "number"
                    ? translate("host:m_c5500a58e0c5")
                    : translate("host:m_cda1d55c5231")
                }
                value={first}
                onChange={(e) => setFirst(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && applyCondition()}
              />
              {TWO_VALUES.has(operator ?? "") && (
                <Input
                  size="sm"
                  className="figure text-[11px]"
                  type={kind === "date" ? "date" : "text"}
                  placeholder={translate("host:m_b56f36b529db")}
                  value={second}
                  onChange={(e) => setSecond(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && applyCondition()}
                />
              )}
            </div>
          )}
          <Button size="sm" className="h-6 text-[11px]" onClick={applyCondition}>
            {" "}
            {translate("host:m_3abb58a89933")}{" "}
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-1.5 border-t pt-2">
          <div className="relative shrink-0">
            <Search className="text-muted-foreground absolute top-2 left-2 size-3" />
            <Input
              aria-label={translate("host:m_55eecb1bfe85", { v0: column })}
              size="sm"
              className="pl-6 text-[11px]"
              placeholder={translate("host:m_44ce7ae909bb")}
              value={search}
              onChange={(e) => void refresh(e.target.value)}
            />
          </div>
          <div
            data-slot="column-values"
            className="flex min-h-10 flex-1 flex-col gap-0.5 overflow-auto"
          >
            {loading && <Spinner />}
            {loadError && <p className="text-destructive text-[11px]">{loadError}</p>}
            {list && (
              <label className="flex items-center gap-1.5 text-[11px]">
                <Checkbox
                  checked={picked.mode === "all"}
                  onCheckedChange={(checked) =>
                    setPicked(checked === true ? { mode: "all" } : { mode: "only", values: [] })
                  }
                />{" "}
                {translate("host:m_9197506cdb48")}{" "}
              </label>
            )}
            {shown.map((item) => (
              <label key={item} className="figure flex items-center gap-1.5 text-[11px]">
                <Checkbox
                  checked={isPicked(picked, item)}
                  onCheckedChange={(checked) =>
                    setPicked((current) => togglePicked(current, item, checked === true))
                  }
                />
                <span className="min-w-0 truncate">{item}</span>
              </label>
            ))}
          </div>

          {list?.truncated && (
            <p className="text-muted-foreground shrink-0 text-[11px]">
              {list.distinct == null ? (
                translate("host:m_5e830152cb31", { v0: list.values.length })
              ) : (
                <>
                  {" "}
                  {translate("host:m_e5ca6766a19f")} {list.distinct}{" "}
                  {translate("host:m_dc2560283788")} {list.values.length}{" "}
                  {translate("host:m_82f65d9485ba")}{" "}
                </>
              )}
            </p>
          )}
          <Button
            size="sm"
            className="h-6 shrink-0 text-[11px]"

            disabled={picked.mode === "all" && !value}
            onClick={() => onChange(pickedCondition(column, picked))}
          >
            {" "}
            {translate("host:m_1818d2f851f1")}{" "}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
