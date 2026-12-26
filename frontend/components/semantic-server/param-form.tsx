"use client";

import { ChevronDown, Eraser, Undo2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getLocale, i18n, translate } from "@/i18n/runtime";
import type { ParamCheck } from "@/lib/contracts.gen";
import { groupParams, type Param, type Values } from "@/lib/semantic-server";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:semanticServer.${key}`, params);

const DEFAULT = "__default__";


function readable(param: Param, value: number | null | undefined): string {
  if (value == null) return "";
  if (param.kind === "duration") return `${value}s`;
  if (param.kind !== "size") return String(value);
  for (const [unit, size] of [
    ["GB", 1024 ** 3],
    ["MB", 1024 ** 2],
    ["KB", 1024],
  ] as const) {
    if (value >= size && value % size === 0) return `${value / size}${unit}`;
  }
  return `${value}B`;
}

function range(param: Param): string | null {
  if (param.minimum == null && param.maximum == null) return null;
  const unit = param.units?.length ? ` (${param.units.join(" / ")})` : "";
  return (
    t("range", { min: readable(param, param.minimum), max: readable(param, param.maximum) }) + unit
  );
}


function describe(param: Param): string {
  const key = `common:semanticServer.param.${param.key}`;
  if (i18n.exists(key)) return translate(key);
  const text = param.description ?? {};
  const locale = getLocale();
  return text[locale] ?? text[locale.split("-")[0]] ?? text.en ?? "";
}

function Field({
  param,
  value,
  dirty,
  version,
  missing,
  previous,
  onChange,
}: {
  param: Param;
  value: string;
  dirty: boolean;
  version: string;

  missing: boolean;

  previous?: string;
  onChange: (value: string) => void;
}) {
  const id = `ss-${param.group}-${param.key}`;
  const fallback = param.default ?? t("builtIn");
  const choices =
    param.kind === "bool"
      ? param.group === "pg"
        ? ["on", "off"]
        : ["true", "false"]
      : param.kind === "enum"
        ? (param.choices ?? [])
        : null;
  return (
    <div
      className={`grid gap-1.5 rounded-md p-2 sm:grid-cols-[minmax(0,1fr)_14rem] ${dirty ? "bg-accent/60" : ""}`}
      data-param={`${param.group}.${param.key}`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="flex flex-wrap items-center gap-2 text-sm">
          <code className="font-mono text-xs break-all">{param.key}</code>
          {dirty && <Badge variant="outline">{t("modified")}</Badge>}
        </label>
        <span className="text-muted-foreground text-xs">{describe(param)}</span>
        <span className="text-muted-foreground text-xs">
          {t("defaultValue", { value: fallback })}
          {range(param) ? ` · ${range(param)}` : ""}
        </span>
        {previous && (
          <span className="text-xs text-amber-700 dark:text-amber-400">
            {t("defaultChanged", { version, previous })}
          </span>
        )}
        {missing && (
          <span className="text-xs text-amber-700 dark:text-amber-400">
            {t("paramMissing", { version })}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1">
        {choices ? (
          <Select
            value={value || DEFAULT}
            onValueChange={(next) => onChange(next === DEFAULT ? "" : next)}
          >
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT}>{t("useDefault", { value: fallback })}</SelectItem>
              {choices.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {choice}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            id={id}
            value={value}
            placeholder={fallback}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("reset")}
          title={t("reset")}
          disabled={!value}
          onClick={() => onChange("")}
        >
          <Undo2 />
        </Button>
      </div>
    </div>
  );
}

export function ParamForm({
  catalog,
  values,
  dirty,
  version,
  check,
  onChange,
}: {
  catalog: Param[];
  values: Values;
  dirty: Set<string>;
  version: string;
  check?: ParamCheck;
  onChange: (group: string, key: string, value: string) => void;
}) {
  const missing = new Set(check?.missing ?? []);
  return (
    <div className="flex flex-col gap-3">
      {groupParams(catalog).map(([group, params]) => {
        const changed = params.filter((p) => dirty.has(`${group}.${p.key}`)).length;
        return (
          <Collapsible key={group} defaultOpen={group === "cube" || group === "pg"}>
            <Card>
              <CardHeader className="pb-2">
                <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 text-left">
                  <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                    {t(`group.${group}`)}
                    {changed > 0 && <Badge>{t("changedCount", { count: changed })}</Badge>}
                  </CardTitle>
                  <ChevronDown className="size-4 shrink-0" />
                </CollapsibleTrigger>
                <p className="text-muted-foreground text-xs">{t(`groupHint.${group}`)}</p>
              </CardHeader>
              <CollapsibleContent>
                <CardContent className="flex flex-col gap-1">
                  {params.map((param) => (
                    <Field
                      key={param.key}
                      param={param}
                      value={values[group]?.[param.key] ?? ""}
                      dirty={dirty.has(`${group}.${param.key}`)}
                      version={version}
                      missing={missing.has(`${group}.${param.key}`)}
                      previous={check?.defaults?.[`${group}.${param.key}`]?.previous}
                      onChange={(value) => onChange(group, param.key, value)}
                    />
                  ))}
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>
        );
      })}
    </div>
  );
}


export function InactiveParams({
  inactive,
  version,
  clearing,
  onToggle,
}: {
  inactive: Values;
  version: string;
  clearing: Set<string>;
  onToggle: (name: string) => void;
}) {
  const items = Object.entries(inactive).flatMap(([group, entries]) =>
    Object.entries(entries).map(([key, value]) => ({ name: `${group}.${key}`, value })),
  );
  if (!items.length) return null;
  return (
    <Card data-testid="inactive-params">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{t("inactiveTitle")}</CardTitle>
        <p className="text-muted-foreground text-xs">{t("inactiveHint", { version })}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        {items.map(({ name, value }) => {
          const marked = clearing.has(name);
          return (
            <div
              key={name}
              data-param={name}
              className={`flex items-center gap-2 rounded-md p-2 text-sm ${marked ? "bg-accent/60" : ""}`}
            >
              <code
                className={`min-w-0 flex-1 font-mono text-xs break-all ${marked ? "line-through" : ""}`}
              >
                {name} = {value}
              </code>
              <Button variant="ghost" size="sm" onClick={() => onToggle(name)}>
                {marked ? <Undo2 /> : <Eraser />}
                {t(marked ? "undoClear" : "clear")}
              </Button>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
