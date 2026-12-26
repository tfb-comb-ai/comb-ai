"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useId, useMemo, useState } from "react";
import { ArrowLeftRight, X } from "lucide-react";
import { Plus, Trash2 } from "@/components/icons/animated";
import type { DatasetSpec, SemanticModelDraft, SemanticModelIssue } from "@/lib/contracts.gen";
import {
  cubes,
  findJoin,
  inferRelationship,
  joinSql,
  objects,
  parseJoinKeys,
  removeJoin,
  reverseJoin,
  upsertJoin,
  type JoinPair,
  type Relationship,
  type Selection,
} from "@/lib/semantic-model";
import { SqlEditor } from "@/components/sql/editor";
import {
  Choicebox,
  ChoiceboxIndicator,
  ChoiceboxItem,
  ChoiceboxItemDescription,
  ChoiceboxItemHeader,
  ChoiceboxItemTitle,
} from "@/components/kibo-ui/choicebox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/animate-ui/components/radix/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const RELATIONSHIPS: { value: Relationship; title: string; ratio: string }[] = [
  {
    value: "many_to_one",
    get title() {
      return translate("host:m_90e4a2a6f194");
    },
    ratio: "N:1",
  },
  {
    value: "one_to_many",
    get title() {
      return translate("host:m_e019a8f8bfc7");
    },
    ratio: "1:N",
  },
  {
    value: "one_to_one",
    get title() {
      return translate("host:m_0cc998eed7dd");
    },
    ratio: "1:1",
  },
];

const FAMILY: Record<string, string> = {
  get string() {
    return translate("host:m_dd81861811e5");
  },
  get integer() {
    return translate("host:m_c5500a58e0c5");
  },
  get decimal() {
    return translate("host:m_c5500a58e0c5");
  },
  get boolean() {
    return translate("host:m_8e607148f445");
  },
  get date() {
    return translate("host:m_8b6ff498515b");
  },
  get timestamp() {
    return translate("host:m_8b6ff498515b");
  },
};

const ONE_SIDES: Record<Relationship, ("source" | "target")[]> = {
  many_to_one: ["target"],
  one_to_many: ["source"],
  one_to_one: ["source", "target"],
};
const complete = (pair: JoinPair) => !!pair.source && !!pair.target;


export function JoinInspector({
  draft,
  source,
  target,
  datasetOf,
  issues,
  disabled,
  onChange,
  onSelect,
}: {
  draft: SemanticModelDraft;
  source: string;
  target: string;
  datasetOf: (cube: string) => DatasetSpec | undefined;
  issues: SemanticModelIssue[];
  disabled: boolean;
  onChange: (d: SemanticModelDraft) => void;
  onSelect: (s: Selection) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const uid = useId();
  const join = findJoin(draft, source, target);
  const sql = String(join?.sql ?? "");

  const parsed = sql.trim() ? parseJoinKeys(sql, source, target) : [];
  const sourceDs = datasetOf(source);
  const targetDs = datasetOf(target);

  const key = `${source}\n${target}`;
  const [local, setLocal] = useState({ key, sql, rows: parsed ?? [], custom: false });
  const mine = local.key === key;
  const rows = mine && local.sql === sql ? local.rows : (parsed ?? []);
  const custom = parsed === null || (mine && local.custom);
  const tables = useMemo(
    () => ({
      CUBE: sourceDs?.columns.map((c) => c.column) ?? [],
      [target]: targetDs?.columns.map((c) => c.column) ?? [],
    }),
    [sourceDs, targetDs, target],
  );
  if (!join)
    return <p className="text-muted-foreground text-sm">{translate("host:m_1a238edf0db4")}</p>;

  const title = (name: string) => {
    const cube = cubes(draft).find((c) => c.name === name);
    return typeof cube?.title === "string" && cube.title ? cube.title : name;
  };
  const [from, to] = [title(source), title(target)];
  const patch = (p: Record<string, unknown>) => onChange(upsertJoin(draft, source, target, p));
  const writeRows = (next: JoinPair[]) => {
    const nextSql = joinSql(target, next.filter(complete));
    setLocal({ key, sql: nextSql, rows: next, custom: false });
    patch({ sql: nextSql });
  };

  const current = RELATIONSHIPS.find((r) => r.value === join.relationship)?.value ?? "";
  const pairs = parsed ?? [];
  const inferred = inferRelationship(
    sourceDs?.primary_key ?? [],
    targetDs?.primary_key ?? [],
    pairs,
  );
  const recommended = pairs.length ? inferred.relationship : null;
  const describe: Record<Relationship, string> = {
    many_to_one: translate("host:m_6e5ba6cb4b10", { v0: from, v1: to }),
    one_to_many: translate("host:m_440d9be5a993", { v0: from, v1: to }),
    one_to_one: translate("host:m_c4b6f839e227"),
  };


  const oneSide = current || inferred.relationship;
  const sides = oneSide ? ONE_SIDES[oneSide] : [];
  const pkHints =
    custom || !pairs.length
      ? []
      : sides.flatMap((side) => {
          const ds = side === "source" ? sourceDs : targetDs;
          const pk = ds?.primary_key ?? [];
          const used = pairs.map((pair) => pair[side]);
          const missing = pk.filter((c) => !used.includes(c));
          if (!pk.length || !missing.length) return [];
          return [{ side, pk, missing, partial: missing.length < pk.length }];
        });
  const fillMissing = (side: "source" | "target", missing: string[]) => {
    const other = side === "target" ? sourceDs : targetDs;
    const guess = (c: string) => (other?.columns.some((col) => col.column === c) ? c : "");
    writeRows([
      ...rows.filter((r) => r.source || r.target),
      ...missing.map((c) =>
        side === "target" ? { source: guess(c), target: c } : { source: c, target: guess(c) },
      ),
    ]);
  };
  const typeHint = (pair: JoinPair) => {
    const left = FAMILY[sourceDs?.columns.find((c) => c.column === pair.source)?.type ?? ""];
    const right = FAMILY[targetDs?.columns.find((c) => c.column === pair.target)?.type ?? ""];
    return left && right && left !== right
      ? translate("host:m_62ad8b3246b3", { v0: left, v1: right })
      : null;
  };

  const reversed = reverseJoin(draft, source, target);
  const reverseHint = reversed
    ? translate("host:m_efe7850aa3fd")
    : findJoin(draft, target, source)
      ? translate("host:m_d056fbedc271", { v0: to, v1: from })
      : translate("host:m_bd4485929d4c");
  const viewsThrough = objects(draft.native?.views)
    .filter((view) =>
      objects(view.cubes).some((path) => {
        const hops = String(path.join_path ?? "").split(".");
        return hops.some((hop, index) => hop === source && hops[index + 1] === target);
      }),
    )
    .map((view) => String(view.name));
  const shownRows = rows.length ? rows : [{ source: "", target: "" }];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">
            {from} → {to}
          </h3>
          <p className="text-muted-foreground text-xs">
            {translate("host:m_929823495629")}
            {from}
            {translate("host:m_5ba072f49bd5")}
          </p>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={reversed ? -1 : 0}>
              <Button
                variant="outline"
                size="sm"
                disabled={disabled || !reversed}
                onClick={() => {
                  if (!reversed) return;
                  onChange(reversed);
                  onSelect({ kind: "join", source: target, target: source });
                }}
              >
                <ArrowLeftRight data-icon="inline-start" /> {translate("host:m_14c3997ea975")}{" "}
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{reverseHint}</TooltipContent>
        </Tooltip>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          {translate("host:m_c08ef00a26b0")} {from} {translate("host:m_5508e437abc6")}
        </legend>
        <Choicebox
          value={current}
          onValueChange={(value) => patch({ relationship: value })}
          disabled={disabled}
          aria-label={translate("host:m_f900872232aa")}
          className="gap-2"
        >
          {RELATIONSHIPS.map((r) => (
            <ChoiceboxItem key={r.value} value={r.value} id={`${uid}-${r.value}`}>
              <div className="flex items-start gap-2">
                <ChoiceboxIndicator className="mt-0.5" />
                <ChoiceboxItemHeader>
                  <ChoiceboxItemTitle>
                    {localizedRecordField(r, "title", uiLocale)}
                    <span className="text-muted-foreground font-mono text-xs">{r.ratio}</span>
                    {recommended === r.value && (
                      <Badge variant="secondary">{translate("host:m_1452deafc6d9")}</Badge>
                    )}
                  </ChoiceboxItemTitle>
                  <ChoiceboxItemDescription>{describe[r.value]}</ChoiceboxItemDescription>
                </ChoiceboxItemHeader>
              </div>
            </ChoiceboxItem>
          ))}
        </Choicebox>
        <p className="text-muted-foreground text-xs">
          {" "}
          {translate("host:m_4ec3e9195ae3")}
          {from} {translate("host:m_dc878952cac2")} {to}）。
        </p>
      </fieldset>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={`${uid}-custom`}>{translate("host:m_963791b47b3f")}</Label>
          <Switch
            id={`${uid}-custom`}
            checked={custom}
            disabled={disabled || parsed === null}
            onCheckedChange={(on) => setLocal({ key, sql, rows: parsed ?? [], custom: on })}
          />
        </div>
        {custom ? (
          <>
            <div className="h-32 overflow-hidden rounded-md border">
              <SqlEditor
                value={sql}
                tables={tables}
                readOnly={disabled}
                onChange={(text) => patch({ sql: text })}
              />
            </div>
            <p className="text-muted-foreground text-xs">
              {parsed === null
                ? translate("host:m_3db99d386643", { v0: target })
                : translate("host:m_9bd43da89082", { v0: target })}
            </p>
          </>
        ) : (
          <>
            <div className="text-muted-foreground grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-x-1.5 text-xs">
              <span className="truncate">
                {from} {translate("host:m_ea8057c474b6")}
              </span>
              <span />
              <span className="truncate">
                {to} {translate("host:m_ea8057c474b6")}
              </span>
              <span className="w-7" />
            </div>
            {shownRows.map((pair, index) => {
              const hint = typeHint(pair);
              const update = (p: Partial<JoinPair>) =>
                writeRows(shownRows.map((r, i) => (i === index ? { ...r, ...p } : r)));
              return (
                <div key={index} className="flex flex-col gap-1">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-x-1.5">
                    <ColumnSelect
                      label={translate("host:m_014e5ba1ce34", { v0: from, v1: index + 1 })}
                      value={pair.source}
                      dataset={sourceDs}
                      disabled={disabled}
                      invalid={!!hint}
                      onChange={(column) => update({ source: column })}
                    />
                    <span className="text-muted-foreground text-xs">=</span>
                    <ColumnSelect
                      label={translate("host:m_014e5ba1ce34", { v0: to, v1: index + 1 })}
                      value={pair.target}
                      dataset={targetDs}
                      disabled={disabled}
                      invalid={!!hint}
                      onChange={(column) => update({ target: column })}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={translate("host:m_4079cb377189", { v0: index + 1 })}
                      disabled={disabled || shownRows.length === 1}
                      onClick={() => writeRows(shownRows.filter((_, i) => i !== index))}
                    >
                      <X />
                    </Button>
                  </div>
                  {hint && <p className="text-destructive text-xs">{hint}</p>}
                </div>
              );
            })}
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              disabled={disabled}
              onClick={() => writeRows([...shownRows, { source: "", target: "" }])}
            >
              <Plus data-icon="inline-start" /> {translate("host:m_80c99aca45cb")}{" "}
            </Button>
            {pkHints.map((h) => (
              <p
                key={h.side}
                className={
                  h.partial ? "text-destructive text-xs" : "text-warning-foreground text-xs"
                }
              >
                {h.partial ? (
                  <>
                    {title(h.side === "source" ? source : target)}{" "}
                    {translate("host:m_03c78d3f33f8")}
                    {h.pk.join(", ")}
                    {translate("host:m_359c09f621e8")} {h.missing.join(", ")}
                    {translate("host:m_7e268410913c")}{" "}
                    <Button
                      variant="link"
                      size="xs"
                      className="h-auto px-1"
                      disabled={disabled}
                      onClick={() => fillMissing(h.side, h.missing)}
                    >
                      {" "}
                      {translate("host:m_20afd923b8e3")}{" "}
                    </Button>
                  </>
                ) : (
                  translate("host:m_185f3bd7deec", {
                    v0: title(h.side === "source" ? source : target),
                  })
                )}
              </p>
            ))}
            {(!sourceDs || !targetDs) && (
              <p className="text-muted-foreground text-xs">
                {!sourceDs ? from : to} {translate("host:m_b41761480c25")}{" "}
              </p>
            )}
          </>
        )}
      </div>

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" className="text-destructive self-start" disabled={disabled}>
            <Trash2 data-icon="inline-start" /> {translate("host:m_974b6b5f5705")}{" "}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {" "}
              {translate("host:m_2f9daa828907")} {from} → {to}{" "}
              {translate("host:m_b7d715030437")}{" "}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {viewsThrough.length
                ? translate("host:m_2f0328941f5a", { v0: viewsThrough.join("、") })
                : translate("host:m_da3fbdf846a7")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                onChange(removeJoin(draft, source, target));
                onSelect({ kind: "cube", name: source });
              }}
            >
              {" "}
              {translate("host:m_2f9daa828907")}{" "}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ColumnSelect({
  label,
  value,
  dataset,
  disabled,
  invalid,
  onChange,
}: {
  label: string;
  value: string;
  dataset: DatasetSpec | undefined;
  disabled: boolean;
  invalid: boolean;
  onChange: (column: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const columns = dataset?.columns ?? [];

  const stray = value && !columns.some((c) => c.column === value);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} aria-invalid={invalid || !!stray} className="w-full">
        <SelectValue placeholder={translate("host:m_6f0cb685c6b5")}>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {stray && (
          <SelectItem value={value}>
            {value}
            <span className="text-destructive text-xs">{translate("host:m_4e51b67dd32c")}</span>
          </SelectItem>
        )}
        {columns.map((c) => (
          <SelectItem key={c.column} value={c.column}>
            {c.column}
            <span className="text-muted-foreground text-xs">
              {FAMILY[c.type]}
              {dataset?.primary_key?.includes(c.column) ? translate("host:m_ae6294b1b39a") : ""}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
