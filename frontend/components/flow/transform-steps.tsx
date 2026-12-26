"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useMemo, useState } from "react";
import {
  CircleAlert,
  EllipsisVertical,
  GripVertical,
  MoveDown,
  MoveUp,
  Pin,
  Power,
  PowerOff,
} from "lucide-react";
import { Copy, Plus, Trash2 } from "@/components/icons/animated";

import {
  AddButton,
  ColumnList,
  ColumnPicker,
  ConditionRows,
  RemoveButton,
  SortRows,
  UnknownColumnsHint,
} from "@/components/flow/column-fields";
import { VarInput } from "@/components/flow/var-input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  Aggregation,
  ColumnCast,
  JoinKey,
  RenameRule,
  TransformStep,
} from "@/lib/contracts.gen";
import type { VarGroup } from "@/lib/flow-vars";
import { columnsAt, shifted, summarizeStep } from "@/lib/transform-steps";
import { useCompiledSteps } from "@/lib/hooks";
import { cn } from "@/lib/utils";

type Kind = TransformStep["kind"];


const KINDS: { group: string; items: { kind: Kind; label: string; hint: string }[] }[] = [
  {
    get group() {
      return translate("host:m_e5908e24c8e8");
    },
    items: [
      {
        kind: "filter",
        get label() {
          return translate("host:m_b53a27fa3e29");
        },
        get hint() {
          return translate("host:m_11e6182b82c8");
        },
      },
      {
        kind: "distinct",
        get label() {
          return translate("host:m_7ff9d1803fe7");
        },
        get hint() {
          return translate("host:m_42f45837e4f5");
        },
      },
      {
        kind: "sort",
        get label() {
          return translate("host:m_d8c8bfadecdf");
        },
        get hint() {
          return translate("host:m_bc3a1e4c4d99");
        },
      },
      {
        kind: "slice",
        get label() {
          return translate("host:m_e16925daa473");
        },
        get hint() {
          return translate("host:m_eba74acc5199");
        },
      },
    ],
  },
  {
    get group() {
      return translate("host:m_7e4c909b5659");
    },
    items: [
      {
        kind: "select",
        get label() {
          return translate("host:m_a110258359c6");
        },
        get hint() {
          return translate("host:m_77e222b50e99");
        },
      },
      {
        kind: "rename",
        get label() {
          return translate("host:m_0d0cbac2eee5");
        },
        get hint() {
          return translate("host:m_acee8dd0b20a");
        },
      },
      {
        kind: "cast",
        get label() {
          return translate("host:m_fe920ffc003e");
        },
        get hint() {
          return translate("host:m_3f8c4677619c");
        },
      },
      {
        kind: "compute",
        get label() {
          return translate("host:m_5d36f97fc738");
        },
        get hint() {
          return translate("host:m_67a38ec3b06b");
        },
      },
    ],
  },
  {
    get group() {
      return translate("host:m_bd0a40247497");
    },
    items: [
      {
        kind: "aggregate",
        get label() {
          return translate("host:m_a4768faecb38");
        },
        get hint() {
          return translate("host:m_7337c5db4030");
        },
      },
    ],
  },
  {
    get group() {
      return translate("host:m_9408f20347d3");
    },
    items: [
      {
        kind: "join",
        get label() {
          return translate("host:m_a5574109f020");
        },
        get hint() {
          return translate("host:m_c9f9d4786c35");
        },
      },
      {
        kind: "union",
        get label() {
          return translate("host:m_528e5174c2d4");
        },
        get hint() {
          return translate("host:m_5a583a1db269");
        },
      },
    ],
  },
];


const LABELS: Record<Kind, string> = {
  get source() {
    return translate("host:m_186be2232e2c");
  },
  ...Object.fromEntries(KINDS.flatMap((g) => g.items.map((i) => [i.kind, i.label]))),
} as Record<Kind, string>;

const CAST_TYPES: { value: ColumnCast["type"]; label: string }[] = [
  {
    value: "string",
    get label() {
      return translate("host:m_6aaf0b1804f9");
    },
  },
  {
    value: "integer",
    get label() {
      return translate("host:m_67e2bb6ef67b");
    },
  },
  {
    value: "decimal",
    get label() {
      return translate("host:m_d1b3c44dc4cd");
    },
  },
  {
    value: "boolean",
    get label() {
      return translate("host:m_8e607148f445");
    },
  },
  {
    value: "date",
    get label() {
      return translate("host:m_70d0c1b33626");
    },
  },
  {
    value: "timestamp",
    get label() {
      return translate("host:m_90dba12191b0");
    },
  },
];

const AGG_FUNCS: { value: NonNullable<Aggregation["func"]>; label: string }[] = [
  {
    value: "sum",
    get label() {
      return translate("host:m_2819237ddb01");
    },
  },
  {
    value: "count",
    get label() {
      return translate("host:m_21179deb9a74");
    },
  },
  {
    value: "count_distinct",
    get label() {
      return translate("host:m_1e96cd1f49bf");
    },
  },
  {
    value: "avg",
    get label() {
      return translate("host:m_a49ffd73bc85");
    },
  },
  {
    value: "min",
    get label() {
      return translate("host:m_d80c21a20490");
    },
  },
  {
    value: "max",
    get label() {
      return translate("host:m_9730c15f3c19");
    },
  },
];


function blank(kind: Kind): TransformStep {
  return { kind, enabled: true };
}












export function TransformFields({
  config,
  patch,
  vars,
  sqlField,
  fill,
}: {
  config: Record<string, unknown>;
  patch: (part: Record<string, unknown>) => void;
  vars: VarGroup[];

  sqlField: React.ReactNode;

  fill?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const mode = config.mode === "steps" ? "steps" : "sql";
  const steps = (config.steps ?? []) as TransformStep[];
  const live = steps.filter((s) => s.enabled !== false).length;
  const compiled = useCompiledSteps(steps.length ? steps : null);



  const strandedSql = live === 0 && !["", BLANK_SQL].includes(String(config.sql ?? "").trim());

  const pickMode = (value: "steps" | "sql") => {


    const carry =
      value === "sql" && mode === "steps" && live > 0 && compiled.data?.sql
        ? { sql: compiled.data.sql }
        : {};
    patch({ mode: value, ...carry });
  };

  return (
    <>
      <ModeRow
        label={translate("host:m_0abfd282b40d")}
        mode={mode}
        onPick={pickMode}
        options={TRANSFORM_MODES}
      />
      {mode === "steps" && strandedSql ? (
        <p className="text-destructive flex items-start gap-1.5 text-[11px]">
          <CircleAlert className="mt-px size-3.5 shrink-0" /> {translate("host:m_d94f298ed6d2")}
          <b>{translate("host:m_082f91ede804")}</b> {translate("host:m_2fa6c1c69479")}{" "}
        </p>
      ) : null}
      {mode === "steps" ? (
        <StepPipeline
          steps={steps}
          onChange={(next) => patch({ steps: next })}
          vars={vars}
          sql={compiled.data?.sql ?? ""}
          error={compiled.data?.error ?? ""}
          fill={fill}
        />
      ) : (
        sqlField
      )}
    </>
  );
}









export function ModeRow<T extends string>({
  label,
  ...rest
}: {
  label: string;
  mode: T;
  onPick: (next: T) => void;
  options: readonly { value: T; label: string; disabled?: boolean }[];
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <span className="text-sm leading-none font-medium">{label}</span>
      <ModeSwitch {...rest} />
    </div>
  );
}


export function ModeSwitch<T extends string>({
  mode,
  onPick,
  options,
}: {
  mode: T;
  onPick: (next: T) => void;
  options: readonly { value: T; label: string; disabled?: boolean }[];
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="bg-muted inline-flex shrink-0 rounded-md p-0.5">
      {options.map((item) => (
        <button
          key={item.value}
          type="button"
          disabled={item.disabled}
          onClick={() => onPick(item.value)}
          className={cn(
            "rounded-sm px-2.5 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50",
            mode === item.value
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {localizedRecordField(item, "label", uiLocale)}
        </button>
      ))}
    </div>
  );
}


const BLANK_SQL = "SELECT * FROM input";

const TRANSFORM_MODES = [
  {
    value: "steps",
    get label() {
      return translate("host:m_4ec7d4554df9");
    },
  },
  { value: "sql", label: "SQL" },
] as const;









function StepPipeline({
  steps,
  onChange,
  vars,
  sql,
  error,
  fill,
}: {
  steps: TransformStep[];
  onChange: (next: TransformStep[]) => void;
  vars: VarGroup[];
  sql: string;
  error: string;
  fill?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const [current, setCurrent] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const upstream = useMemo(
    () => vars.filter((g) => g.kind !== "item" && g.kind !== "start").map((g) => g.name),
    [vars],
  );
  const upstreamColumns = useMemo(() => [...new Set(vars.flatMap((g) => g.columns))], [vars]);








  const pinned = steps[0]?.kind === "source";
  const rest = pinned ? steps.slice(1) : steps;
  const display: TransformStep[] = [pinned ? steps[0] : { kind: "source", enabled: true }, ...rest];


  const commit = (nextRest: TransformStep[], source?: TransformStep) => {
    const head = source ?? (pinned ? steps[0] : null);
    onChange(head ? [head, ...nextRest] : nextRest);
  };

  const patchAt = (index: number, part: Partial<TransformStep>) => {
    if (index === 0) {
      commit(rest, { ...display[0], ...part });
      return;
    }
    commit(rest.map((s, i) => (i === index - 1 ? { ...s, ...part } : s)));
  };

  const move = (from: number, to: number) => {

    if (from < 1 || to < 1 || to > rest.length || from === to) return;
    const next = [...rest];
    next.splice(to - 1, 0, ...next.splice(from - 1, 1));
    commit(next);


    setCurrent(current === 0 ? 0 : shifted(current - 1, from - 1, to - 1) + 1);
  };

  const step = display[current];

  return (
    <>



      <div
        className={cn(
          "-mx-4 flex items-stretch border-y",
          fill ? "min-h-0 flex-1" : "max-h-[60vh]",
        )}
      >
        <div className="flex w-48 shrink-0 flex-col border-r">
          <div className="text-muted-foreground border-b px-2 py-1 text-[10px]">
            {translate("host:m_4ec7d4554df9")}
          </div>
          <ol className="max-h-[46vh] min-h-24 flex-1 overflow-y-auto p-1">
            {display.map((item, index) => (
              <StepRow
                key={index}
                index={index}
                step={item}
                total={display.length}
                active={index === current}

                locked={index === 0}
                dropTarget={dragging !== null && over === index && dragging !== index && index > 0}
                onSelect={() => setCurrent(index)}
                onToggle={() => patchAt(index, { enabled: item.enabled === false })}
                onMove={(to) => move(index, to)}
                onDuplicate={() => {
                  const next = [...rest];
                  next.splice(index, 0, structuredClone(item));
                  commit(next);
                  setCurrent(index + 1);
                }}
                onRemove={() => {
                  commit(rest.filter((_, i) => i !== index - 1));
                  setCurrent(Math.max(0, Math.min(current, display.length - 2)));
                }}
                onDragStart={() => setDragging(index)}
                onDragOver={() => setOver(index)}
                onDrop={() => {
                  if (dragging !== null) move(dragging, index);
                  setDragging(null);
                  setOver(null);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
              />
            ))}
          </ol>
          <div className="border-t p-1">
            <AddStepMenu
              onPick={(kind) => {
                commit([...rest, blank(kind)]);
                setCurrent(display.length);
              }}
            />
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">


          <div className={cn("min-h-32 flex-1 overflow-y-auto", !fill && "max-h-[38vh]")}>
            {step === undefined ? (
              <p className="text-muted-foreground py-12 text-center text-xs">
                {" "}
                {translate("host:m_7557a5ea3a2d")}{" "}
              </p>
            ) : (
              <div className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {current === 0 ? null : (
                    <span className="figure text-muted-foreground text-[11px]">
                      {" "}
                      {translate("host:m_af50a0fe2a50")} {current}{" "}
                      {translate("host:m_a621b7cd7ae3")}{" "}
                    </span>
                  )}
                  {current === 0 ? (
                    <span className="text-sm font-medium">{translate("host:m_186be2232e2c")}</span>
                  ) : (
                    <Select
                      value={step.kind}
                      onValueChange={(v) => patchAt(current, { kind: v as Kind })}
                    >
                      <SelectTrigger size="sm" className="h-8 w-40">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {KINDS.map((group) => (
                          <SelectGroup key={group.group}>
                            <SelectLabel className="text-[10px]">{group.group}</SelectLabel>
                            {group.items.map((item) => (
                              <SelectItem key={item.kind} value={item.kind} className="text-xs">
                                {localizedRecordField(item, "label", uiLocale)}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  <span className="text-muted-foreground text-[11px]">
                    {KINDS.flatMap((g) => g.items).find((i) => i.kind === step.kind)?.hint}
                  </span>
                </div>
                <StepFields
                  step={step}
                  index={current}
                  known={columnsAt(display, current, upstreamColumns)}
                  upstream={upstream}
                  vars={vars}
                  onPatch={(part) => patchAt(current, part)}
                />
              </div>
            )}
          </div>


          <div className="bg-muted/40 shrink-0 border-t">
            <div className="text-muted-foreground flex items-baseline gap-2 px-2 pt-1.5 text-[10px]">
              <span className="text-foreground shrink-0 font-medium">
                {translate("host:m_c3dff4cd2651")}
              </span>
              <span className="truncate"> {translate("host:m_d9f5599706d4")} </span>
            </div>
            <pre className="figure max-h-24 min-h-12 overflow-auto px-2 pb-2 text-[10px] leading-relaxed whitespace-pre-wrap">
              {error ? (
                <span className="text-destructive">{error}</span>
              ) : (
                sql ||
                (steps.length ? translate("host:m_a70cbad28147") : translate("host:m_cdcf4789c8e6"))
              )}
            </pre>
          </div>
        </div>
      </div>
    </>
  );
}


function StepRow({
  index,
  step,
  total,
  active,
  locked,
  dropTarget,
  onSelect,
  onToggle,
  onMove,
  onDuplicate,
  onRemove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  index: number;
  step: TransformStep;
  total: number;
  active: boolean;

  locked?: boolean;
  dropTarget: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onMove: (to: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragOver: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
}) {
  const { locale: uiLocale } = useLocale();


  const [armed, setArmed] = useState(false);
  const enabled = step.enabled !== false;

  return (


    <li
      draggable={armed && !locked}
      onClick={onSelect}
      onDragStart={onDragStart}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver();
      }}
      onDrop={(e) => {
        e.preventDefault();
        setArmed(false);
        onDrop();
      }}
      onDragEnd={() => {
        setArmed(false);
        onDragEnd();
      }}
      className={cn(
        "group relative cursor-pointer rounded-sm border border-transparent",
        active && "bg-accent border-border",
        dropTarget && "border-primary border-dashed",
        !enabled && "opacity-55",
      )}
    >
      <div className="flex items-center gap-1 px-1 py-1">
        {locked ? (
          <Pin className="text-muted-foreground/60 size-3" />
        ) : (
          <button
            type="button"
            aria-label={translate("host:m_0e4e4a908897")}
            onPointerDown={() => setArmed(true)}
            onPointerUp={() => setArmed(false)}
            onClick={(e) => e.stopPropagation()}
            className="text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing"
          >
            <GripVertical className="size-3.5" />
          </button>
        )}
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <span className="flex items-center gap-1.5">

            <span className="figure text-muted-foreground text-[10px]">{index}</span>
            <span className="text-xs font-medium">{LABELS[step.kind]}</span>
          </span>
          <span className="text-muted-foreground w-full truncate pl-4 text-[10px]">
            {summarizeStep(step)}
          </span>
        </div>
      </div>
      {locked ? null : (
        <>



          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-accent absolute top-1/2 right-0.5 flex -translate-y-1/2 items-center rounded-sm opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100"
          >

            <IconButton
              label={translate("host:m_f853a70b1204")}
              disabled={index <= 1}
              onClick={() => onMove(index - 1)}
            >
              <MoveUp />
            </IconButton>
            <IconButton
              label={translate("host:m_e75e8b4e5c97")}
              disabled={index === total - 1}
              onClick={() => onMove(index + 1)}
            >
              <MoveDown />
            </IconButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={translate("host:m_9f07d2ce4115")}
                  className="text-muted-foreground hover:text-foreground size-6 shrink-0 [&_svg]:size-3.5"
                >
                  <EllipsisVertical />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onSelect={onToggle} className="text-xs">
                  {enabled ? <PowerOff /> : <Power />}
                  {enabled ? translate("host:m_cbbec1cb7a2b") : translate("host:m_dced8ae46345")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onDuplicate} className="text-xs">
                  <Copy /> {translate("host:m_88fa42567c00")}{" "}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onRemove} variant="destructive" className="text-xs">
                  <Trash2 /> {translate("host:m_8ab8fcb9aae7")}{" "}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </>
      )}
    </li>
  );
}

function AddStepMenu({ onPick }: { onPick: (kind: Kind) => void }) {
  const { locale: uiLocale } = useLocale();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 text-xs">
          <Plus /> {translate("host:m_f2ee4d080167")}{" "}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {KINDS.map((group) => (
          <DropdownMenuGroup key={group.group}>
            <DropdownMenuLabel className="text-muted-foreground text-[10px]">
              {group.group}
            </DropdownMenuLabel>
            {group.items.map((item) => (
              <DropdownMenuItem
                key={item.kind}
                onSelect={() => onPick(item.kind)}
                className="flex-col items-start gap-0"
              >
                <span className="text-xs">{localizedRecordField(item, "label", uiLocale)}</span>
                <span className="text-muted-foreground text-[10px]">{item.hint}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  destructive,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  active?: boolean;
  children: React.ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "text-muted-foreground size-6 shrink-0 [&_svg]:size-3.5",
        destructive ? "hover:text-destructive" : "hover:text-foreground",
        active && "text-foreground",
      )}
    >
      {children}
    </Button>
  );
}

function StepFields({
  step,
  index,
  known,
  upstream,
  vars,
  onPatch,
}: {
  step: TransformStep;
  index: number;
  known: string[];
  upstream: string[];
  vars: VarGroup[];
  onPatch: (part: Partial<TransformStep>) => void;
}) {
  const { locale: uiLocale } = useLocale();

  switch (step.kind) {
    case "source":
      return (
        <>
          <UpstreamPicker
            label={translate("host:m_534cb3fa8fbf")}
            upstream={upstream}
            value={step.input ?? ""}
            onChange={(input) => onPatch({ input })}
          />
          <p className="text-muted-foreground text-[11px]">
            {" "}
            {translate("host:m_b779e84b3d39")}
            <b>{translate("host:m_6b1a9e7c9ec5")}</b> {translate("host:m_ffb086055026")}{" "}
            {step.input ? translate("host:m_1cbaee2e79ea") : translate("host:m_4fdfc882e1a7")}
          </p>
        </>
      );

    case "filter":
      return (
        <>
          <ConditionRows
            known={known}
            value={step.filters ?? []}
            onChange={(filters) => onPatch({ filters })}
          />
          <p className="text-muted-foreground text-[11px]">{translate("host:m_aa83cd0bbaab")}</p>
          <UnknownColumnsHint known={known} />
        </>
      );

    case "distinct":
      return (
        <>
          <ColumnList
            known={known}
            value={step.columns ?? []}
            onChange={(columns) => onPatch({ columns })}
            addLabel={translate("host:m_e30c0fc57bab")}
          />
          <p className="text-muted-foreground text-[11px]">
            {" "}
            {translate("host:m_4defb2bd9544")}
            <b>{translate("host:m_ea9ca325e50f")}</b>
            {translate("host:m_e553b1cdbe1a")}{" "}
          </p>
        </>
      );

    case "sort":
      return (
        <>
          <SortRows
            known={known}
            value={step.order_by ?? []}
            onChange={(order_by) => onPatch({ order_by })}
          />
          <p className="text-muted-foreground text-[11px]"> {translate("host:m_f4bfea437a4f")} </p>
        </>
      );

    case "slice":
      return (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground w-12 shrink-0 text-[11px]">
              {translate("host:m_fc50a99caae0")}
            </span>
            <Input
              type="number"
              className="figure h-8 w-24 text-xs"
              value={String(step.offset ?? 0)}
              onChange={(e) => onPatch({ offset: Number(e.target.value) || 0 })}
            />
            <span className="text-muted-foreground text-[11px]">
              {translate("host:m_c491e4914844")}
            </span>
            <Input
              type="number"
              className="figure h-8 w-24 text-xs"
              placeholder={translate("host:m_5c55a67935af")}
              value={step.limit == null ? "" : String(step.limit)}
              onChange={(e) =>
                onPatch({ limit: e.target.value ? Number(e.target.value) || 1 : null })
              }
            />
            <span className="text-muted-foreground text-[11px]">
              {translate("host:m_4cc7b00050cb")}
            </span>
          </div>
          <p className="text-muted-foreground text-[11px]"> {translate("host:m_7838b2b568a8")} </p>
        </>
      );

    case "select":
      return (
        <>
          <div className="flex gap-1">
            {(
              [
                ["all", translate("host:m_17185ff041de")],
                ["include", translate("host:m_d2c86e3c866e")],
                ["exclude", translate("host:m_3417c1a3234e")],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={(step.column_mode ?? "all") === value ? "default" : "outline"}
                className="h-7 flex-1 text-xs"
                onClick={() => onPatch({ column_mode: value })}
              >
                {label}
              </Button>
            ))}
          </div>
          {(step.column_mode ?? "all") === "all" ? null : (
            <ColumnList
              known={known}
              value={step.columns ?? []}
              onChange={(columns) => onPatch({ columns })}
            />
          )}
        </>
      );

    case "rename": {
      const rules = step.rules ?? [];
      const patchRule = (i: number, part: Partial<RenameRule>) =>
        onPatch({ rules: rules.map((r, k) => (k === i ? { ...r, ...part } : r)) });
      return (
        <>
          <div className="space-y-1.5">
            {rules.map((rule, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1.5">
                <ColumnPicker
                  known={known}
                  value={rule.source}
                  className="min-w-24 flex-1"
                  onChange={(source) => patchRule(i, { source })}
                />
                <span className="text-muted-foreground shrink-0 text-xs">→</span>
                <Input
                  className="figure h-8 min-w-24 flex-1 text-xs"
                  placeholder={translate("host:m_749c44d6f0e1")}
                  value={rule.target}
                  onChange={(e) => patchRule(i, { target: e.target.value })}
                />
                <RemoveButton
                  label={translate("host:m_c02fdcf208b3")}
                  onClick={() => onPatch({ rules: rules.filter((_, k) => k !== i) })}
                />
              </div>
            ))}
            <AddButton
              label={translate("host:m_c9f9e18b0623")}
              onClick={() => onPatch({ rules: [...rules, { source: "", target: "" }] })}
            />
          </div>
          <p className="text-muted-foreground text-[11px]">{translate("host:m_37302ef523c9")}</p>
        </>
      );
    }

    case "cast": {
      const casts = step.casts ?? [];
      const patchCast = (i: number, part: Partial<ColumnCast>) =>
        onPatch({ casts: casts.map((c, k) => (k === i ? { ...c, ...part } : c)) });
      return (
        <>
          <div className="space-y-1.5">
            {casts.map((cast, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1.5">
                <ColumnPicker
                  known={known}
                  value={cast.column}
                  className="min-w-28 flex-1"
                  onChange={(column) => patchCast(i, { column })}
                />
                <Select
                  value={cast.type}
                  onValueChange={(v) => patchCast(i, { type: v as ColumnCast["type"] })}
                >
                  <SelectTrigger size="sm" className="h-8 w-28 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CAST_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value} className="text-xs">
                        {localizedRecordField(t, "label", uiLocale)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <RemoveButton
                  label={translate("host:m_8756bd7cb3ab")}
                  onClick={() => onPatch({ casts: casts.filter((_, k) => k !== i) })}
                />
              </div>
            ))}
            <AddButton
              label={translate("host:m_af7a538b932d")}
              onClick={() => onPatch({ casts: [...casts, { column: "", type: "string" }] })}
            />
          </div>
          <p className="text-muted-foreground text-[11px]">
            {" "}
            {translate("host:m_a270177478a6")} <b>{translate("host:m_75a7f49573c8")}</b>
            {translate("host:m_3aa767a7dbd4")}{" "}
          </p>
        </>
      );
    }

    case "compute":
      return (
        <>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground w-12 shrink-0 text-[11px]">
              {translate("host:m_749c44d6f0e1")}
            </span>
            <Input
              className="figure h-8 flex-1 text-xs"
              placeholder={translate("host:m_81954a898da9")}
              value={step.column ?? ""}
              onChange={(e) => onPatch({ column: e.target.value })}
            />
          </div>
          <VarInput
            multiline
            rows={3}
            groups={vars}
            className="figure min-h-16 text-xs"
            placeholder={translate("host:m_2dafc307db1e")}
            value={step.expression ?? ""}
            onChange={(expression) => onPatch({ expression })}
          />
          <p className="text-muted-foreground text-[11px]">
            {" "}
            {translate("host:m_28ed4544bce7")} <span className="figure">CASE WHEN … END</span>、
            <span className="figure">ROW_NUMBER() OVER (PARTITION BY …)</span>{" "}
            {translate("host:m_7ab0dda0d970")}{" "}
          </p>
        </>
      );

    case "aggregate": {
      const measures = step.measures ?? [];
      const patchMeasure = (i: number, part: Partial<Aggregation>) =>
        onPatch({ measures: measures.map((m, k) => (k === i ? { ...m, ...part } : m)) });
      return (
        <>
          <p className="text-muted-foreground text-[11px]">{translate("host:m_ec3d4e4b36af")}</p>
          <ColumnList
            known={known}
            value={step.columns ?? []}
            onChange={(columns) => onPatch({ columns })}
            addLabel={translate("host:m_7947bb53906f")}
          />
          <p className="text-muted-foreground pt-1 text-[11px]">
            {translate("host:m_b87e67c7dae0")}
          </p>
          <div className="space-y-1.5">
            {measures.map((measure, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1.5">
                <Select
                  value={measure.func ?? "sum"}
                  onValueChange={(v) => patchMeasure(i, { func: v as Aggregation["func"] })}
                >
                  <SelectTrigger size="sm" className="h-8 w-24 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AGG_FUNCS.map((f) => (
                      <SelectItem key={f.value} value={f.value} className="text-xs">
                        {localizedRecordField(f, "label", uiLocale)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <ColumnPicker
                  known={known}
                  value={measure.column ?? ""}
                  className="min-w-28 flex-1"
                  onChange={(column) => patchMeasure(i, { column })}
                />
                <Input
                  className="figure h-8 min-w-24 flex-1 text-xs"
                  placeholder={translate("host:m_ff782d2987cb")}
                  value={measure.alias ?? ""}
                  onChange={(e) => patchMeasure(i, { alias: e.target.value })}
                />
                <RemoveButton
                  label={translate("host:m_3ee6711ae37a")}
                  onClick={() => onPatch({ measures: measures.filter((_, k) => k !== i) })}
                />
              </div>
            ))}
            <AddButton
              label={translate("host:m_04aed1c39fdf")}
              onClick={() => onPatch({ measures: [...measures, { func: "sum", column: "" }] })}
            />
          </div>
          <p className="text-muted-foreground text-[11px]"> {translate("host:m_6a0e02163a83")} </p>
        </>
      );
    }

    case "join": {
      const keys = step.on ?? [];
      const patchKey = (i: number, part: Partial<JoinKey>) =>
        onPatch({ on: keys.map((k, n) => (n === i ? { ...k, ...part } : k)) });
      return (
        <>
          <UpstreamPicker
            label={translate("host:m_494f1fe2ce57")}
            upstream={upstream}
            value={step.input ?? ""}
            onChange={(input) => onPatch({ input })}
            allowMerged={false}
          />
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground w-12 shrink-0 text-[11px]">
              {translate("host:m_91697a026c35")}
            </span>
            <Select
              value={step.how ?? "inner"}
              onValueChange={(v) => onPatch({ how: v as TransformStep["how"] })}
            >
              <SelectTrigger size="sm" className="h-8 flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inner" className="text-xs">
                  {" "}
                  {translate("host:m_0a6c3332f2b7")}{" "}
                </SelectItem>
                <SelectItem value="left" className="text-xs">
                  {" "}
                  {translate("host:m_1c2d6e4f4f76")}{" "}
                </SelectItem>
                <SelectItem value="right" className="text-xs">
                  {" "}
                  {translate("host:m_420d4d40d892")}{" "}
                </SelectItem>
                <SelectItem value="full" className="text-xs">
                  {" "}
                  {translate("host:m_cb65292c00c5")}{" "}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            {keys.map((key, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1.5">
                <ColumnPicker
                  known={known}
                  value={key.left}
                  className="min-w-24 flex-1"
                  onChange={(left) => patchKey(i, { left })}
                />
                <span className="text-muted-foreground shrink-0 text-xs">=</span>
                <Input
                  className="figure h-8 min-w-24 flex-1 text-xs"
                  placeholder={translate("host:m_ee738edf650d")}
                  value={key.right}
                  onChange={(e) => patchKey(i, { right: e.target.value })}
                />
                <RemoveButton
                  label={translate("host:m_4b72a036d05d")}
                  onClick={() => onPatch({ on: keys.filter((_, n) => n !== i) })}
                />
              </div>
            ))}
            <AddButton
              label={translate("host:m_2c3189edf61c")}
              onClick={() => onPatch({ on: [...keys, { left: "", right: "" }] })}
            />
          </div>
          <p className="text-muted-foreground text-[11px]"> {translate("host:m_ba3af44a216b")} </p>
        </>
      );
    }

    case "union":
      return (
        <>
          <UpstreamPicker
            label={translate("host:m_b07ece270100")}
            upstream={upstream}
            value={step.input ?? ""}
            onChange={(input) => onPatch({ input })}
            allowMerged={false}
          />
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground w-12 shrink-0 text-[11px]">
              {translate("host:m_91697a026c35")}
            </span>
            <Select
              value={step.set_op ?? "union"}
              onValueChange={(v) => onPatch({ set_op: v as TransformStep["set_op"] })}
            >
              <SelectTrigger size="sm" className="h-8 flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="union" className="text-xs">
                  {" "}
                  {translate("host:m_a7b183acf011")}{" "}
                </SelectItem>
                <SelectItem value="intersect" className="text-xs">
                  {" "}
                  {translate("host:m_4c98dba6e229")}{" "}
                </SelectItem>
                <SelectItem value="except" className="text-xs">
                  {" "}
                  {translate("host:m_1657dec5803d")}{" "}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="text-muted-foreground text-[11px]">
            <b>{translate("host:m_e05565677021")}</b>
            {translate("host:m_931ee559f3b4")}{" "}
          </p>
        </>
      );
  }
}


function UpstreamPicker({
  label,
  upstream,
  value,
  onChange,
  allowMerged = true,
}: {
  label: string;
  upstream: string[];
  value: string;
  onChange: (next: string) => void;

  allowMerged?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="flex items-center gap-1.5">
      <span className="text-muted-foreground w-12 shrink-0 text-[11px]">{label}</span>
      {upstream.length === 0 ? (
        <Input
          className="figure h-8 flex-1 text-xs"
          placeholder={translate("host:m_16afeda6cb00")}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <Select
          value={value || (allowMerged ? "__merged__" : undefined)}
          onValueChange={(v) => onChange(v === "__merged__" ? "" : v)}
        >
          <SelectTrigger size="sm" className="h-8 flex-1">
            <SelectValue placeholder={translate("host:m_9d9e129b3a13")} />
          </SelectTrigger>
          <SelectContent>
            {allowMerged ? (
              <SelectItem value="__merged__" className="text-xs">
                {" "}
                {translate("host:m_01042c17d695")}{" "}
              </SelectItem>
            ) : null}
            {upstream.map((name) => (
              <SelectItem key={name} value={name} className="text-xs">
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
