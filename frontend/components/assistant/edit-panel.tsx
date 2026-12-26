"use client";

import {
  ChevronRight,
  CornerLeftUp,
  Loader2,
  MessageSquarePlus,
  Redo2,
  RotateCcw,
  Send,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import {
  ChoiceField,
  ColorField,
  FieldsField,
  NumberField,
  Row,
  Section,
  SwitchField,
  TextField,
  type StyleVar,
} from "@/components/assistant/edit-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { PropSpec } from "@/lib/assistant/card-props";
import {
  defaultLabelPosition,
  defaultSeriesType,
  isPie,
  LABEL_POSITIONS,
  LINE_TYPES,
  parseChartStyle,
  serializeChartStyle,
  seriesKind,
  STYLE_BOUNDS,
  withChart,
  withSeries,
  type ChartStyle,
  type SeriesStyle,
} from "@/lib/assistant/chart-style";
import {
  BOX_FIELDS,
  BOX_GROUPS,
  boxChange,
  clampBox,
  computedBox,
  fieldView,
  type BoxGroup,
  type BoxValues,
  type LockReason,
  readBox,
  tailwindMode,
  type BoxFieldName,
} from "@/lib/assistant/container-style";
import { ev } from "@/lib/assistant/edit-v2-text";
import { lockText, ScrubInput, StyleRow, type Scrub } from "@/components/assistant/style-field";
import {
  checkValue,
  groupProps,
  listAt,
  seriesCount,
  splitList,
  type EditTarget,
  type PropGroup,
} from "@/lib/assistant/edit-target";
import { enumLabel, panelHint } from "@/lib/assistant/enum-labels";
import type { ElementChange } from "@/lib/assistant/page-source";
import { pe } from "@/lib/assistant/page-edit-text";
import type { SaveState } from "@/lib/assistant/use-page-edit";
import type { EditItem } from "@/lib/data-app";


const UNITS: Record<string, string> = {
  height: "px",
  "axis-font-size": "px",
  "title-size": "px",
  "label-rotate": "°",
};

const SERIES_TYPES = ["line", "bar", "area"] as const;
const TYPE_LABEL = () => ({ line: pe.typeLine(), bar: pe.typeBar(), area: pe.typeArea() });

type Apply = (change: ElementChange, label: string) => string | null;

const groupTitle = (group: PropGroup) =>
  ({
    whole: pe.groupWhole(),
    data: pe.groupData(),
    axis: pe.groupAxis(),
    legend: pe.groupLegend(),
    series: pe.groupSeries(),
    number: pe.groupNumber(),
    other: pe.groupOther(),
    advanced: pe.groupAdvanced(),
  })[group];


function warnOf(spec: PropSpec, result: ReturnType<typeof checkValue>, raw: string) {
  if (result.value === null)
    return result.reason && result.reason !== "number" && result.reason !== "pattern"
      ? pe.badValue(result.reason)
      : pe.badValue(raw);
  if (!result.clamped) return undefined;
  return spec.type === "number"
    ? pe.clampedTo(result.value, spec.min ?? "", spec.max ?? "")
    : pe.cutTo(spec.maxLength ?? "");
}


function PropControl({
  spec,
  target,
  vars,
  onApply,
}: {
  spec: PropSpec;
  target: EditTarget;
  vars: StyleVar[];
  onApply: Apply;
}) {
  const id = useId();
  const scrub = useRef<Scrub | null>(null);
  const [warn, setWarn] = useState<string>();
  const value = target.values[spec.name] ?? "";
  const label = spec.label ?? spec.name;
  const fallback = spec.default == null || spec.default === "" ? null : String(spec.default);

  const unset = spec.required || fallback !== null ? undefined : pe.unset();
  const reset =
    fallback !== null && !spec.required
      ? pe.resetTo(spec.type === "enum" ? enumLabel(spec.name, fallback) : fallback)
      : undefined;
  const members =
    target.members[(spec.of ? target.values[spec.of] : target.values.query) ?? ""] ?? [];
  const write = (raw: string, final = true) => {
    const result = checkValue(spec, raw);
    setWarn(final || result.value === null ? warnOf(spec, result, raw) : undefined);
    if (result.value === null) return;
    const failure = onApply({ attrs: { [`data-${spec.name}`]: result.value || null } }, label);
    if (failure) setWarn(failure);
  };
  const color = Boolean(spec.pattern?.includes("#[0-9a-fA-F]{6}")) && spec.type === "string";
  let control: ReactNode;
  if (spec.name === "query" || (spec.name === "detail-query" && target.queries.length))
    control = (
      <ChoiceField
        id={id}
        value={value}
        options={target.queries.map((name) => ({ value: name, label: name }))}
        unset={unset ?? (spec.required ? undefined : pe.unset())}
        onCommit={write}
      />
    );
  else if (spec.type === "enum")
    control = (
      <ChoiceField
        id={id}
        value={value}
        options={(spec.enum ?? []).map((item) => ({
          value: item,
          label: enumLabel(spec.name, item),
        }))}
        unset={unset}
        current={fallback ?? undefined}
        reset={reset}
        onCommit={write}
      />
    );
  else if (spec.type === "boolean")
    control = (
      <SwitchField
        id={id}
        checked={(value || fallback) === "true"}
        onCommit={(on) => write(String(on))}
      />
    );
  else if (spec.type === "number")
    control = (
      <ScrubInput
        id={id}

        value={value || fallback || ""}
        origin={value ? "set" : fallback ? "default" : "none"}
        bounds={{ min: spec.min, max: spec.max, step: spec.step ?? 1 }}
        unit={UNITS[spec.name]}
        scrubRef={scrub}
        onCommit={write}
      />
    );
  else if (color)
    control = (
      <ColorField
        id={id}
        value={value}
        vars={vars}
        placeholder={pe.followStyle()}
        onCommit={write}
      />
    );
  else if (spec.type === "field" && members.length)
    control = (
      <ChoiceField
        id={id}
        value={value}
        options={members.map((member) => ({ value: member, label: member }))}
        unset={unset ?? (spec.required ? undefined : pe.unset())}
        onCommit={write}
      />
    );
  else if (spec.type === "fields" && members.length)
    control = <FieldsField id={id} value={value} members={members} onCommit={write} />;
  else
    control = (
      <TextField
        id={id}
        value={value}
        placeholder={fallback ?? undefined}
        maxLength={spec.maxLength}
        onCommit={(raw) => write(raw, false)}
      />
    );
  return (
    <StyleRow
      id={id}
      label={label}
      origin={value ? "set" : fallback !== null ? "default" : "none"}
      hint={panelHint(spec, target.props)}
      warn={warn}
      name={spec.name}
      scrub={spec.type === "number" ? proxyScrub(scrub) : undefined}
      bounds={
        spec.type === "number" ? { min: spec.min, max: spec.max, step: spec.step ?? 1 } : undefined
      }
      onClear={spec.required ? undefined : () => write("")}
    >
      {control}
    </StyleRow>
  );
}


function useChartStyle(target: EditTarget, onApply: Apply) {
  const style = parseChartStyle(target.values["chart-style"]);
  const write = (next: ChartStyle, label: string) =>
    onApply({ attrs: { "data-chart-style": serializeChartStyle(next) || null } }, label);
  return { style, write };
}

const POSITION_LABEL = () => ({
  top: pe.posTop(),
  inside: pe.posInside(),
  bottom: pe.posBottom(),
  left: pe.posLeft(),
  right: pe.posRight(),
  outside: pe.posOutside(),
});


function SeriesDetail({
  id,
  kind,
  pie,
  labelDefault,
  value,
  vars,
  onPatch,
}: {
  id: string;
  kind: { line: boolean; bar: boolean };
  pie: boolean;

  labelDefault: (typeof LABEL_POSITIONS)[number];
  value: SeriesStyle;
  vars: StyleVar[];
  onPatch: (patch: Partial<SeriesStyle>, label: string) => void;
}) {
  const number = (raw: string, key: keyof typeof STYLE_BOUNDS) =>
    raw.trim() === "" ? undefined : Number(raw);
  const bounds = (key: keyof typeof STYLE_BOUNDS, unit = "px") => ({
    min: STYLE_BOUNDS[key][0],
    max: STYLE_BOUNDS[key][1],
    step: 1,
    unit,
  });
  const positions = LABEL_POSITIONS.filter((p) =>
    pie ? p === "inside" || p === "outside" : p !== "outside",
  );
  return (
    <>
      {kind.line ? (
        <>
          <Row id={`${id}-lt`} label={pe.lineType()} name="series.lineType">
            <ChoiceField
              id={`${id}-lt`}
              value={value.lineType ?? ""}
              options={LINE_TYPES.map((type) => ({
                value: type,
                label: { solid: pe.lineSolid(), dashed: pe.lineDashed(), dotted: pe.lineDotted() }[
                  type
                ],
              }))}
              current="solid"
              reset={pe.resetTo(pe.lineSolid())}
              onCommit={(next) =>
                onPatch({ lineType: (next || undefined) as SeriesStyle["lineType"] }, pe.lineType())
              }
            />
          </Row>
          <Row id={`${id}-lw`} label={pe.lineWidth()} name="series.lineWidth">
            <NumberField
              id={`${id}-lw`}
              value={value.lineWidth === undefined ? "" : String(value.lineWidth)}
              bounds={bounds("lineWidth")}
              onCommit={(raw) => onPatch({ lineWidth: number(raw, "lineWidth") }, pe.lineWidth())}
            />
          </Row>
          <Row id={`${id}-sm`} label={pe.smooth()} name="series.smooth">
            <SwitchField
              id={`${id}-sm`}
              checked={value.smooth ?? false}
              onCommit={(on) => onPatch({ smooth: on }, pe.smooth())}
            />
          </Row>
          <Row id={`${id}-sy`} label={pe.symbol()} name="series.symbol">
            <SwitchField
              id={`${id}-sy`}
              checked={value.symbol ?? true}
              onCommit={(on) => onPatch({ symbol: on }, pe.symbol())}
            />
          </Row>
          {value.symbol !== false ? (
            <Row id={`${id}-ss`} label={pe.symbolSize()} name="series.symbolSize">
              <NumberField
                id={`${id}-ss`}
                value={value.symbolSize === undefined ? "" : String(value.symbolSize)}
                bounds={bounds("symbolSize")}
                onCommit={(raw) =>
                  onPatch({ symbolSize: number(raw, "symbolSize") }, pe.symbolSize())
                }
              />
            </Row>
          ) : null}
        </>
      ) : null}
      {kind.bar ? (
        <>
          <Row id={`${id}-bw`} label={pe.barWidth()} name="series.barWidth">
            <NumberField
              id={`${id}-bw`}
              value={value.barWidth === undefined ? "" : String(value.barWidth)}
              bounds={bounds("barWidth")}
              onCommit={(raw) => onPatch({ barWidth: number(raw, "barWidth") }, pe.barWidth())}
            />
          </Row>
          <Row id={`${id}-br`} label={pe.barRadius()} name="series.barRadius">
            <NumberField
              id={`${id}-br`}
              value={value.barRadius === undefined ? "" : String(value.barRadius)}
              bounds={bounds("barRadius")}
              onCommit={(raw) => onPatch({ barRadius: number(raw, "barRadius") }, pe.barRadius())}
            />
          </Row>
        </>
      ) : null}
      <Row id={`${id}-lb`} label={pe.showValues()} name="series.label">
        <SwitchField
          id={`${id}-lb`}
          checked={value.label ?? false}
          onCommit={(on) => onPatch({ label: on }, pe.showValues())}
        />
      </Row>
      {value.label ? (
        <>
          <Row id={`${id}-lp`} label={pe.labelPosition()} name="series.labelPosition">
            <ChoiceField
              id={`${id}-lp`}
              value={value.labelPosition ?? ""}
              options={positions.map((p) => ({ value: p, label: POSITION_LABEL()[p] }))}
              current={labelDefault}
              reset={pe.resetTo(POSITION_LABEL()[labelDefault])}
              onCommit={(next) =>
                onPatch(
                  { labelPosition: (next || undefined) as SeriesStyle["labelPosition"] },
                  pe.labelPosition(),
                )
              }
            />
          </Row>
          <Row id={`${id}-ls`} label={pe.labelSize()} name="series.labelSize">
            <NumberField
              id={`${id}-ls`}
              value={value.labelSize === undefined ? "" : String(value.labelSize)}
              bounds={bounds("labelSize")}
              onCommit={(raw) => onPatch({ labelSize: number(raw, "labelSize") }, pe.labelSize())}
            />
          </Row>
          <Row id={`${id}-lc`} label={pe.labelColor()} name="series.labelColor">
            <ColorField
              id={`${id}-lc`}
              value={value.labelColor ?? ""}
              vars={vars}
              placeholder={pe.followStyle()}
              onCommit={(next) => onPatch({ labelColor: next || undefined }, pe.labelColor())}
            />
          </Row>
        </>
      ) : null}
    </>
  );
}





function SeriesRows({
  target,
  vars,
  onApply,
}: {
  target: EditTarget;
  vars: StyleVar[];
  onApply: Apply;
}) {
  const uid = useId();
  const hasColors = target.props.some((spec) => spec.name === "colors");
  const hasTypes = target.props.some((spec) => spec.name === "series-types");
  const hasStyle = target.props.some((spec) => spec.name === "chart-style");
  const chart = useChartStyle(target, onApply);
  const componentId = target.component?.id ?? "";
  const pie = isPie(componentId);
  const colors = splitList(target.values.colors ?? "");
  const types = splitList(target.values["series-types"] ?? "");
  const fields = target.props.find((spec) => spec.type === "fields" && spec.required);
  const names = fields ? splitList(target.values[fields.name] ?? "") : [];

  const rows = Array.from({ length: pie ? 1 : seriesCount(target) }, (_, index) => index);
  const seriesColor = (index: number) => `var(--sz-series-${(index % 8) + 1})`;
  const defaultType = (index: number) => defaultSeriesType(componentId, index, target.values);
  return (
    <>
      {pie && hasStyle ? (
        <Row id={`${uid}-ir`} label={pe.innerRadius()} name="chart.innerRadius">
          <NumberField
            id={`${uid}-ir`}
            value={chart.style.innerRadius === undefined ? "" : String(chart.style.innerRadius)}
            bounds={{
              min: STYLE_BOUNDS.innerRadius[0],
              max: STYLE_BOUNDS.innerRadius[1],
              step: 1,
              unit: "%",
            }}
            onCommit={(raw) =>
              chart.write(
                withChart(chart.style, {
                  innerRadius: raw.trim() === "" ? undefined : Number(raw),
                }),
                pe.innerRadius(),
              )
            }
          />
        </Row>
      ) : null}
      {rows.map((index) => (
        <Section
          key={index}
          name={`series-${index}`}
          title={names[index] ? names[index]!.split(".").pop()! : pe.seriesN(index + 1)}
          defaultOpen={index === 0}
          nested
        >
          <div className="space-y-1.5" data-series={index}>
            {hasColors && !pie ? (
              <Row id={`${uid}-c${index}`} label={pe.color()} name={`colors.${index}`}>
                <ColorField
                  id={`${uid}-c${index}`}
                  value={
                    colors[index] && colors[index] !== seriesColor(index) ? colors[index]! : ""
                  }
                  vars={vars}
                  placeholder={pe.followStyle()}
                  current={seriesColor(index)}
                  onCommit={(next) =>
                    onApply(
                      {
                        attrs: {
                          "data-colors":
                            listAt(target.values.colors ?? "", index, next, seriesColor) || null,
                        },
                      },
                      pe.seriesColor(),
                    )
                  }
                />
              </Row>
            ) : null}
            {hasTypes && !pie ? (
              <Row id={`${uid}-t${index}`} label={pe.seriesType()} name={`series-types.${index}`}>
                <ChoiceField
                  id={`${uid}-t${index}`}
                  value={types[index] && types[index] !== "auto" ? types[index]! : ""}
                  options={SERIES_TYPES.map((type) => ({
                    value: type,
                    label: TYPE_LABEL()[type],
                  }))}
                  {...(defaultType(index)
                    ? {
                        current: defaultType(index)!,
                        reset: pe.resetTo(TYPE_LABEL()[defaultType(index)!]),
                      }
                    : { unset: pe.unset() })}
                  onCommit={(next) =>
                    onApply(
                      {
                        attrs: {
                          "data-series-types":
                            listAt(
                              target.values["series-types"] ?? "",
                              index,
                              next,
                              () => "auto",
                            ) || null,
                        },
                      },
                      pe.seriesType(),
                    )
                  }
                />
              </Row>
            ) : null}
            {hasStyle ? (
              <SeriesDetail
                id={`${uid}-d${index}`}
                kind={seriesKind(componentId, types[index])}
                pie={pie}
                labelDefault={defaultLabelPosition(componentId, target.values)}
                value={chart.style.series?.[index] ?? {}}
                vars={vars}
                onPatch={(patch, label) =>
                  chart.write(withSeries(chart.style, index, patch), label)
                }
              />
            ) : null}
          </div>
        </Section>
      ))}
    </>
  );
}


function IntegerTicks({ target, onApply }: { target: EditTarget; onApply: Apply }) {
  const id = useId();
  const chart = useChartStyle(target, onApply);
  return (
    <Row id={id} label={pe.yInteger()} name="chart.yInteger">
      <SwitchField
        id={id}
        checked={chart.style.yInteger ?? false}
        onCommit={(on) =>
          chart.write(withChart(chart.style, { yInteger: on || undefined }), pe.yInteger())
        }
      />
    </Row>
  );
}

const BOX_LABEL = (): Record<BoxFieldName, string> => ({
  display: pe.boxDisplay(),
  col: pe.boxColumns(),
  "width-px": pe.boxWidth(),
  padding: pe.boxPadding(),
  margin: pe.boxMargin(),
  position: pe.boxPosition(),
  background: pe.boxBackground(),
  radius: pe.boxRadius(),
  "border-width": pe.boxBorder(),
  "border-color": pe.boxBorderColor(),
  shadow: pe.boxShadow(),
  opacity: pe.boxOpacity(),
  "height-px": pe.boxHeight(),
  "font-size": pe.fontSize(),
  "font-weight": pe.fontWeight(),
  color: pe.textColor(),
  "line-height": pe.lineHeight(),
  "text-align": pe.textAlign(),
});
const boxGroupTitle = (group: BoxGroup) =>
  ({
    type: ev.groupType(),
    layout: pe.groupLayout(),
    spacing: ev.groupSpacing(),
    size: ev.groupSize(),
    background: ev.groupBackground(),
    border: ev.groupBorder(),
    effects: ev.groupEffects(),
  })[group];
const OPTION_LABEL = (): Record<string, string> => ({
  block: pe.displayBlock(),
  flex: pe.displayFlex(),
  grid: pe.displayGrid(),
  "inline-block": pe.displayInline(),
  none: pe.displayNone(),
  static: pe.positionStatic(),
  relative: pe.positionRelative(),
  sticky: pe.positionSticky(),
  sm: pe.shadowSm(),
  md: pe.shadowMd(),
  lg: pe.shadowLg(),
  left: pe.alignLeft(),
  center: pe.alignCenter(),
  right: pe.alignRight(),
  justify: pe.alignJustify(),
  "300": pe.weight300(),
  "400": pe.weight400(),
  "500": pe.weight500(),
  "600": pe.weight600(),
  "700": pe.weight700(),
  "800": pe.weight800(),
});





function BoxControl({
  name,
  attrs,
  source,
  vars,
  current: actual,
  inherited,
  lock,
  onApply,
}: {
  name: BoxFieldName;

  attrs: { class?: string; style?: string };
  source: string;
  vars: StyleVar[];

  current: BoxValues;
  inherited: readonly string[];
  lock?: LockReason;
  onApply: Apply;
}) {
  const id = useId();
  const scrub = useRef<Scrub | null>(null);
  const [warn, setWarn] = useState<string>();
  const field = BOX_FIELDS.find((item) => item.name === name)!;
  const label = BOX_LABEL()[name];
  const view = fieldView(name, readBox(attrs), actual, inherited, lock);
  const written = view.origin === "set" ? view.value : "";
  const tailwind = tailwindMode(source, attrs.class ?? "");
  const write = (raw: string, final = true) => {
    if (lock) return;
    const result = clampBox(name, raw);
    if (result.value === null) {
      setWarn(pe.badValue(raw));
      return;
    }
    setWarn(
      final && result.clamped && field.type === "number"
        ? pe.clampedTo(result.value, field.min, field.max)
        : undefined,
    );
    const failure = onApply(boxChange(attrs, name, result.value, tailwind), label);
    if (failure) setWarn(failure);
  };
  const shown = view.origin === "set" ? undefined : view.value || undefined;
  let control: ReactNode;
  if (field.type === "color")
    control = (
      <ColorField
        id={id}
        value={written}
        vars={vars}
        current={shown}
        disabled={Boolean(lock)}
        onCommit={write}
      />
    );
  else if (field.type === "enum")
    control = (
      <ChoiceField
        id={id}
        value={written}
        disabled={Boolean(lock)}
        options={[
          ...field.options,

          ...(shown && !field.options.includes(shown) ? [shown] : []),
        ].map((option) => ({
          value: option,
          label: OPTION_LABEL()[option] ?? option,
        }))}
        unset={pe.unset()}
        current={shown}
        reset={pe.restoreOriginal()}
        onCommit={write}
      />
    );
  else if (name === "col")
    control = (
      <ChoiceField
        id={id}
        value={written}
        disabled={Boolean(lock)}
        options={Array.from({ length: 12 }, (_, i) => String(i + 1)).map((n) => ({
          value: n,
          label: n === "12" ? pe.fullRow() : pe.columnsN(n),
        }))}
        unset={pe.fullRow()}
        onCommit={write}
      />
    );
  else
    control = (
      <ScrubInput
        id={id}
        value={view.value}
        origin={view.origin}
        locked={Boolean(lock)}
        bounds={{ min: field.min, max: field.max, step: field.step }}
        unit={field.unit}
        units={field.units}
        scrubRef={scrub}
        onCommit={write}
      />
    );
  return (
    <StyleRow
      id={id}
      label={label}
      origin={view.origin}
      locked={lock}
      warn={warn}
      name={`box.${name}`}
      scrub={field.type === "number" && name !== "col" ? proxyScrub(scrub) : undefined}
      bounds={
        field.type === "number" ? { min: field.min, max: field.max, step: field.step } : undefined
      }
      onClear={() => write("")}
    >
      {control}
    </StyleRow>
  );
}


const proxyScrub = (ref: React.MutableRefObject<Scrub | null>): Scrub => ({
  start: () => ref.current?.start() ?? null,
  move: (value) => ref.current?.move(value),
  end: () => ref.current?.end(),
});


function InfoRows({ item }: { item: EditItem }) {
  const rows: [string, string, string][] = [
    ["tag", ev.infoTag(), item.component ? `${item.tag} · ${item.component}` : item.tag],
    ["selector", ev.infoSelector(), item.selector ?? item.path],
    [
      "box",
      ev.infoBox(),
      `${Math.round(item.rect.width)} × ${Math.round(item.rect.height)} @ ${Math.round(item.rect.x)}, ${Math.round(item.rect.y)}`,
    ],
    ...(item.name ? [["name", ev.infoName(), item.name] as [string, string, string]] : []),
    ...(item.role ? [["role", ev.infoRole(), item.role] as [string, string, string]] : []),
    ...(item.text ? [["text", ev.infoText(), item.text] as [string, string, string]] : []),
  ];
  return (
    <dl
      className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-1.5 gap-y-1 text-xs"
      data-slot="edit-info"
    >
      {rows.map(([key, label, value]) => (
        <div key={key} className="contents" data-info={key}>
          <dt className="text-muted-foreground truncate pl-3">{label}</dt>
          <dd className="font-mono text-[11px] break-all select-text">{value}</dd>
        </div>
      ))}
    </dl>
  );
}


function ContentField({ value, onCommit }: { value: string; onCommit: (text: string) => void }) {
  const id = useId();
  const [text, setText] = useState(value);
  const commit = () => {
    if (text !== value && text.trim()) onCommit(text);
  };
  return (
    <Row id={id} label={pe.content()} name="box.content">
      <Textarea
        id={id}
        rows={2}
        value={text}
        maxLength={2000}
        className="min-h-8 resize-y py-1.5 text-xs"
        data-slot="edit-content"
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          commit();
        }}
      />
    </Row>
  );
}

function SaveLine({
  save,
  changed,
  history,
  onReset,
  onRetry,
  onReload,
}: {
  save: SaveState;
  changed: boolean;
  history: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
  onReset: () => void;
  onRetry: () => void;
  onReload: () => void;
}) {
  return (
    <div className="space-y-2 border-b px-3 py-2" data-slot="edit-save" data-state={save.kind}>
      <div className="flex items-center gap-2 text-xs">
        <span className="text-muted-foreground min-w-0 flex-1 truncate">
          {save.kind === "saving" ? (
            <span className="inline-flex items-center gap-1">
              <Loader2 className="size-3 animate-spin" />
              {pe.saving()}
            </span>
          ) : save.kind === "pending" ? (
            pe.pendingSave()
          ) : save.kind === "saved" ? (
            pe.savedAs(save.version)
          ) : save.kind === "local" ? (
            <span data-slot="edit-local">{ev.localChanges()}</span>
          ) : (
            pe.liveAutosave()
          )}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          disabled={!history.canUndo}
          aria-label={pe.undo()}
          title={`${pe.undo()} (⌘Z)`}
          data-action="edit-undo"
          onClick={history.undo}
        >
          <Undo2 />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          disabled={!history.canRedo}
          aria-label={pe.redo()}
          title={`${pe.redo()} (⌘⇧Z)`}
          data-action="edit-redo"
          onClick={history.redo}
        >
          <Redo2 />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={!changed}
          data-action="edit-reset"
          title={pe.resetHint()}
          onClick={onReset}
        >
          <RotateCcw data-icon="inline-start" />
          {pe.reset()}
        </Button>
      </div>
      {save.kind === "error" ? (
        <Alert variant="destructive" className="py-2" data-slot="edit-error">
          <AlertDescription className="space-y-1.5 text-xs break-words">
            <p>{pe.notSaved(save.message)}</p>
            <Button type="button" size="xs" variant="outline" onClick={onRetry}>
              {pe.retry()}
            </Button>
          </AlertDescription>
        </Alert>
      ) : save.kind === "conflict" ? (
        <Alert variant="destructive" className="py-2" data-slot="edit-conflict">
          <AlertDescription className="space-y-1.5 text-xs break-words">
            <p>{pe.conflict()}</p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-action="edit-reload"
              onClick={onReload}
            >
              {pe.reloadLatest()}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}









export function EditPanel({
  item,
  target,
  ancestors,
  source,
  vars,
  save,
  changed,
  history,
  onSelectSrc,
  canAsk,
  querySection,
  onApply,
  onAsk,
  onAdd,
  onReset,
  onRetry,
  onReload,
  onClose,
  readOnly = false,
}: {

  readOnly?: boolean;
  item: EditItem;

  target: EditTarget | null;

  ancestors: { src: string; label: string }[];
  source: string;
  vars: StyleVar[];
  save: SaveState;
  changed: boolean;

  history: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };

  onSelectSrc: (src: string) => void;

  canAsk: boolean;

  querySection?: ReactNode;
  onApply: Apply;
  onAsk: (text: string) => void;
  onAdd: () => void;
  onReset: () => void;
  onRetry: () => void;
  onReload: () => void;
  onClose: () => void;
}) {
  const [ask, setAsk] = useState("");
  const component = target?.component;
  const title = component
    ? [component.name ?? `${component.id}@${component.version}`, item.query]
        .filter(Boolean)
        .join(" · ")
    : pe.freeContent(item.tag);
  const groups = component ? groupProps(target!.props) : [];

  const current = computedBox(item.computed);

  const lock: LockReason | undefined = item.locked ?? (readOnly ? "readonly" : undefined);
  const send = () => {
    const text = ask.trim();
    if (!text || !canAsk) return;
    onAsk(text);
    setAsk("");
  };
  const props = (spec: PropSpec) =>
    target ? (
      <PropControl key={spec.name} spec={spec} target={target} vars={vars} onApply={onApply} />
    ) : null;
  return (
    <aside
      className="bg-background flex min-h-0 w-[22rem] max-w-[60%] shrink-0 flex-col border-l"
      aria-label={pe.panel()}
      data-slot="edit-panel"
      data-src={item.src}
      data-card={item.card}
    >
      <header className="flex items-start gap-2 border-b px-3 py-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium" data-slot="edit-title" title={title}>
            {title}
          </h3>
          <p className="text-muted-foreground truncate text-xs">
            {item.title || item.card || item.text || item.tag}
          </p>
          {ancestors.length ? (
            <nav
              aria-label={pe.path()}
              className="text-muted-foreground mt-1 flex min-w-0 items-center gap-0.5 overflow-hidden text-[11px]"
              data-slot="edit-path"
            >
              {ancestors.slice(-3).map((node) => (
                <span key={node.src} className="flex min-w-0 shrink items-center gap-0.5">
                  <button
                    type="button"
                    className="hover:text-foreground max-w-24 truncate rounded px-0.5 hover:underline"
                    title={node.label}
                    data-path-src={node.src}
                    onClick={() => onSelectSrc(node.src)}
                  >
                    {node.label}
                  </button>
                  <ChevronRight className="size-3 shrink-0" />
                </span>
              ))}
              <span className="text-foreground truncate px-0.5">{item.tag}</span>
            </nav>
          ) : null}
        </div>
        {ancestors.length ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={pe.selectParent()}
            title={pe.selectParent()}
            data-action="edit-parent"
            onClick={() => onSelectSrc(ancestors.at(-1)!.src)}
          >
            <CornerLeftUp />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={pe.addToChat()}
          title={pe.addToChat()}
          data-action="edit-add"
          onClick={onAdd}
        >
          <MessageSquarePlus />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={pe.deleteElement()}
          title={pe.deleteElement()}
          data-action="edit-delete"
          disabled={!target || Boolean(lock)}
          onClick={() => onApply({ remove: true }, pe.deleteElement())}
        >
          <Trash2 />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={pe.closePanel()}
          title={pe.closePanel()}
          data-action="edit-close"
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <div className="flex items-end gap-1.5 border-b px-3 py-2">
        <Textarea
          rows={1}
          value={ask}
          placeholder={pe.askPlaceholder()}
          className="max-h-24 min-h-8 resize-none py-1.5 text-xs"
          data-slot="edit-ask"
          onChange={(event) => setAsk(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send();
          }}
        />
        <Button
          type="button"
          size="icon-sm"
          aria-label={pe.send()}
          title={canAsk ? pe.send() : pe.stillGenerating()}
          disabled={!canAsk || !ask.trim()}
          data-action="edit-ask-send"
          onClick={send}
        >
          <Send />
        </Button>
      </div>
      <p
        className="text-muted-foreground border-b px-3 py-1.5 text-[11px] leading-snug"
        data-slot="edit-legend"
        title={ev.panelHint()}
      >
        {ev.scrubHint()} · {ev.legend()}
      </p>
      <SaveLine
        save={save}
        changed={changed}
        history={history}
        onReset={onReset}
        onRetry={onRetry}
        onReload={onReload}
      />
      {lock ? (
        <p
          className="text-muted-foreground bg-muted/40 border-b px-3 py-2 text-xs"
          data-slot="edit-locked"
          data-lock={lock}
        >
          {ev.lockedBanner(lockText(lock))}
        </p>
      ) : null}
      {!target && !lock ? (
        <p className="text-muted-foreground p-3 text-sm" data-slot="edit-missing">
          {pe.elementMissing()}
        </p>
      ) : (
        <Tabs
          defaultValue={component && target ? "props" : "box"}
          className="min-h-0 flex-1 gap-0"
          data-slot="edit-tabs"
        >
          <TabsList className="mx-3 my-2 w-[calc(100%-1.5rem)]">
            {component && target ? (
              <TabsTrigger value="props" className="text-xs" data-tab="props">
                {pe.tabProps()}
              </TabsTrigger>
            ) : null}
            <TabsTrigger value="box" className="text-xs" data-tab="box">
              {pe.tabBox()}
            </TabsTrigger>
            {component && querySection ? (
              <TabsTrigger value="query" className="text-xs" data-tab="query">
                {pe.tabQuery()}
              </TabsTrigger>
            ) : null}
          </TabsList>
          {component && target ? (
            <TabsContent value="props" className="min-h-0 overflow-auto border-t">
              {groups.map(({ group, props: specs }) => (
                <Section
                  key={group}
                  name={group}
                  title={groupTitle(group)}
                  defaultOpen={group !== "advanced" && group !== "number"}
                >
                  {group === "whole" ? (
                    <PropControl
                      spec={{
                        name: "card-title",
                        type: "string",
                        label: pe.cardTitle(),
                        maxLength: 80,
                      }}
                      target={{
                        ...target,
                        values: {
                          ...target.values,
                          "card-title": target.values["card-title"] ?? "",
                        },
                      }}
                      vars={vars}
                      onApply={(change, label) =>
                        onApply(
                          {
                            attrs: {
                              "data-card-title": change.attrs?.["data-card-title"] ?? null,
                            },
                          },
                          label,
                        )
                      }
                    />
                  ) : null}
                  {group === "series" ? (
                    <>
                      <SeriesRows target={target} vars={vars} onApply={onApply} />
                      {specs
                        .filter(
                          (spec) => !["colors", "series-types", "chart-style"].includes(spec.name),
                        )
                        .map(props)}
                    </>
                  ) : group === "axis" ? (
                    <>
                      {specs.map(props)}
                      {target.props.some((spec) => spec.name === "chart-style") ? (
                        <IntegerTicks target={target} onApply={onApply} />
                      ) : null}
                    </>
                  ) : (
                    specs.map(props)
                  )}
                  {group === "advanced" ? (
                    <Row id="edit-card-id" label={pe.cardId()} name="card-id">
                      <div className="flex h-8 items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className="font-mono text-[11px]"
                          data-slot="edit-card-id"
                        >
                          {item.card ?? "—"}
                        </Badge>
                        <Badge variant="secondary" className="font-mono text-[11px]">
                          {`${component.id}@${component.version}`}
                        </Badge>
                      </div>
                    </Row>
                  ) : null}
                </Section>
              ))}
            </TabsContent>
          ) : null}
          <TabsContent value="box" className="min-h-0 overflow-auto border-t">
            <Section name="info" title={ev.groupInfo()} defaultOpen={Boolean(lock)}>
              <InfoRows item={item} />
            </Section>
            {BOX_GROUPS.filter(({ group }) => group !== "type" || !component).map(
              ({ group, fields }) => (
                <Section key={group} name={group} title={boxGroupTitle(group)}>
                  {group === "type" && !lock && target?.tag.text != null && item.textable ? (
                    <ContentField
                      key={target.tag.text}
                      value={target.tag.text}
                      onCommit={(text) => onApply({ text }, pe.textEdited())}
                    />
                  ) : null}
                  {fields.map((name) => (
                    <BoxControl
                      key={name}
                      name={name}
                      attrs={target?.tag.attrs ?? {}}
                      source={source}
                      vars={vars}
                      current={current}
                      inherited={item.inherited ?? []}
                      lock={lock}
                      onApply={onApply}
                    />
                  ))}
                </Section>
              ),
            )}
            {!lock ? (
              <p className="text-muted-foreground px-3 py-2 text-xs">
                {tailwindMode(source, target?.tag.attrs.class ?? "")
                  ? pe.writesClasses()
                  : pe.writesStyle()}
              </p>
            ) : null}
          </TabsContent>
          {component && querySection ? (
            <TabsContent value="query" className="min-h-0 overflow-auto border-t">
              <p className="text-muted-foreground px-3 pt-2 text-xs">{pe.queryReadOnly()}</p>
              {querySection}
            </TabsContent>
          ) : null}
        </Tabs>
      )}
    </aside>
  );
}
