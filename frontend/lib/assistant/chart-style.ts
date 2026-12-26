







import cases from "./chart-style.cases.json";

export type SeriesStyle = {
  lineType?: "solid" | "dashed" | "dotted";
  lineWidth?: number;
  smooth?: boolean;
  symbol?: boolean;
  symbolSize?: number;
  barWidth?: number;
  barRadius?: number;
  label?: boolean;
  labelPosition?: LabelPosition;
  labelSize?: number;
  labelColor?: string;
};
export type LabelPosition = "top" | "inside" | "bottom" | "left" | "right" | "outside";
export type ChartStyle = {
  series?: (SeriesStyle | null)[];
  yInteger?: boolean;
  innerRadius?: number;
};


export const STYLE_BOUNDS = cases.bounds as Record<
  "lineWidth" | "symbolSize" | "barWidth" | "barRadius" | "labelSize" | "innerRadius",
  [number, number]
>;
export const LINE_TYPES = ["solid", "dashed", "dotted"] as const;
export const LABEL_POSITIONS: LabelPosition[] = [
  "top",
  "inside",
  "bottom",
  "left",
  "right",
  "outside",
];
const COLOR = /^(?:#[0-9a-fA-F]{6}|var\(--sz-[a-z0-9-]+\))$/;

export const MAX_SERIES = 8;

const clampNumber = (value: unknown, [min, max]: [number, number]) => {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return undefined;
  return Math.round(Math.min(max, Math.max(min, number)));
};

function cleanSeries(raw: unknown): SeriesStyle | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const out: SeriesStyle = {};
  if (LINE_TYPES.includes(item.lineType as never)) out.lineType = item.lineType as never;
  for (const key of ["lineWidth", "symbolSize", "barWidth", "barRadius", "labelSize"] as const) {
    if (item[key] === undefined) continue;
    const value = clampNumber(item[key], STYLE_BOUNDS[key]);
    if (value !== undefined) out[key] = value;
  }
  for (const key of ["smooth", "symbol", "label"] as const)
    if (typeof item[key] === "boolean") out[key] = item[key] as boolean;
  if (LABEL_POSITIONS.includes(item.labelPosition as never))
    out.labelPosition = item.labelPosition as LabelPosition;
  if (typeof item.labelColor === "string" && COLOR.test(item.labelColor))
    out.labelColor = item.labelColor;
  return Object.keys(out).length ? out : null;
}


export function parseChartStyle(raw: string | undefined): ChartStyle {
  if (!raw?.trim()) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const value = data as Record<string, unknown>;
  const out: ChartStyle = {};
  if (Array.isArray(value.series)) {
    const series = value.series.slice(0, MAX_SERIES).map(cleanSeries);
    while (series.length && series.at(-1) === null) series.pop();
    if (series.length) out.series = series;
  }
  if (typeof value.yInteger === "boolean") out.yInteger = value.yInteger;
  if (value.innerRadius !== undefined) {
    const inner = clampNumber(value.innerRadius, STYLE_BOUNDS.innerRadius);
    if (inner !== undefined) out.innerRadius = inner;
  }
  return out;
}


export function serializeChartStyle(style: ChartStyle): string {
  const clean = parseChartStyle(JSON.stringify(style));
  return Object.keys(clean).length ? JSON.stringify(clean) : "";
}


export function withSeries(style: ChartStyle, index: number, patch: Partial<SeriesStyle>) {
  const series = [...(style.series ?? [])];
  while (series.length <= index) series.push(null);
  const next: Record<string, unknown> = { ...(series[index] ?? {}) };
  for (const [key, value] of Object.entries(patch))
    if (value === undefined) delete next[key];
    else next[key] = value;
  series[index] = Object.keys(next).length ? (next as SeriesStyle) : null;
  return { ...style, series };
}

export function withChart(style: ChartStyle, patch: Pick<ChartStyle, "yInteger" | "innerRadius">) {
  const next: ChartStyle = { ...style };
  for (const [key, value] of Object.entries(patch) as [keyof ChartStyle, never][])
    if (value === undefined) delete next[key];
    else next[key] = value;
  return next;
}


const LINE = new Set(["trend", "small-multiples", "combo", "pareto"]);
const BAR = new Set(["bar", "stack100", "waterfall", "pareto", "histogram", "combo", "bullet"]);
const PIE = new Set(["donut"]);


export function seriesKind(
  componentId: string,
  seriesType: string | undefined,
): { line: boolean; bar: boolean } {
  if (seriesType === "line" || seriesType === "area") return { line: true, bar: false };
  if (seriesType === "bar") return { line: false, bar: true };
  return { line: LINE.has(componentId), bar: BAR.has(componentId) };
}

export const isPie = (componentId: string) => PIE.has(componentId);





export function defaultSeriesType(
  componentId: string,
  index: number,
  values: Record<string, string>,
): "line" | "bar" | null {
  if (componentId === "combo") {
    const bars = (values.bars ?? "").split(",").filter((item) => item.trim()).length;
    return index < bars ? "bar" : "line";
  }
  if (componentId === "pareto") return index === 0 ? "bar" : "line";
  if (LINE.has(componentId)) return "line";
  if (BAR.has(componentId)) return "bar";
  return null;
}


export function defaultLabelPosition(componentId: string, values: Record<string, string>) {
  if (PIE.has(componentId)) return "outside";
  if (componentId === "bullet" || (componentId === "bar" && values.horizontal === "true"))
    return "right";
  return "top";
}
