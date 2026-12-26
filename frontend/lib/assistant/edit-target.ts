



import type { PageComponent } from "@/lib/page-kit";

import { declaredQueries, type PropSpec } from "./card-props";
import { tagAt, type SourceTag } from "./page-source";

export type EditTarget = {
  tag: SourceTag;

  component: PageComponent | null;

  props: PropSpec[];

  values: Record<string, string>;
  queries: string[];
  members: Record<string, string[]>;
};

export function editTarget(
  source: string,
  src: string,
  components: PageComponent[],
  cardProps: PropSpec[],
): EditTarget | null {
  const tag = tagAt(source, src);
  if (!tag) return null;
  const key = tag.attrs["data-sz"];
  const component = key
    ? (components.find((item) => `${item.id}@${item.version}` === key && item.props) ?? null)
    : null;
  const props = component ? [...component.props!, ...cardProps] : [];
  const values: Record<string, string> = { "card-title": tag.attrs["data-card-title"] ?? "" };
  for (const prop of props) values[prop.name] = tag.attrs[`data-${prop.name}`] ?? "";
  const members = component ? declaredQueries(source) : {};
  return { tag, component, props, values, queries: Object.keys(members), members };
}

export type PropGroup =
  "whole" | "data" | "axis" | "legend" | "series" | "number" | "advanced" | "other";


const GROUP_OF: Record<string, PropGroup> = {
  "title-size": "whole",
  height: "whole",
  "x-title": "axis",
  "y-title": "axis",
  "axis-font-size": "axis",
  "label-rotate": "axis",
  "axis-color": "axis",
  "axis-min": "axis",
  "axis-max": "axis",
  legend: "legend",
  colors: "series",
  "series-types": "series",
  "chart-style": "series",
  labels: "series",
  format: "number",
  currency: "number",
  decimals: "number",
  units: "number",
  "chart-title": "advanced",
  description: "advanced",
  "filter-param": "advanced",
  "filter-field": "advanced",
  "detail-query": "advanced",
  "detail-fields": "advanced",
};
export const GROUP_ORDER: PropGroup[] = [
  "whole",
  "data",
  "axis",
  "legend",
  "series",
  "number",
  "other",
  "advanced",
];

const isData = (spec: PropSpec) =>
  spec.name === "query" || spec.type === "field" || spec.type === "fields";


export function groupProps(props: PropSpec[]): { group: PropGroup; props: PropSpec[] }[] {
  const out = new Map<PropGroup, PropSpec[]>();
  for (const spec of props) {
    const group = GROUP_OF[spec.name] ?? (isData(spec) ? "data" : "other");
    if (!out.has(group)) out.set(group, []);
    out.get(group)!.push(spec);
  }
  return GROUP_ORDER.filter((group) => out.has(group)).map((group) => ({
    group,
    props: out.get(group)!,
  }));
}

export const splitList = (value: string) => value.split(",").map((item) => item.trim());





export function listAt(value: string, index: number, next: string, filler: (i: number) => string) {
  const items = value.trim() ? splitList(value) : [];
  while (items.length <= index) items.push(filler(items.length));
  items[index] = next || filler(index);
  while (items.length && (items.at(-1) === "" || items.at(-1) === filler(items.length - 1)))
    items.pop();
  return items.join(",");
}


export function seriesCount(target: EditTarget): number {
  const fields = target.props.find((spec) => spec.type === "fields" && spec.required);
  const count = (name: string) =>
    target.values[name]?.trim() ? splitList(target.values[name]!).length : 0;
  return Math.max(1, fields ? count(fields.name) : 0, count("colors"), count("series-types"));
}





export function checkValue(
  spec: PropSpec,
  raw: string,
): { value: string | null; clamped?: boolean; reason?: string } {
  const text = raw.trim();
  if (text === "") return { value: "" };
  if (spec.type === "number") {
    const number = Number(text);
    if (!Number.isFinite(number)) return { value: null, reason: "number" };
    let value = number;
    if (spec.min !== undefined) value = Math.max(spec.min, value);
    if (spec.max !== undefined) value = Math.min(spec.max, value);
    if (spec.step) {
      const base = spec.min ?? 0;
      value = Number((base + Math.round((value - base) / spec.step) * spec.step).toFixed(10));
      if (spec.max !== undefined && value > spec.max) value -= spec.step;
    }
    return { value: String(value), clamped: value !== number };
  }
  if (spec.type === "enum") return spec.enum?.includes(text) ? { value: text } : { value: null };
  if (spec.type === "string" || spec.type === "list") {
    const items = spec.type === "list" ? splitList(text).filter(Boolean) : [text];
    const pattern = spec.pattern ? new RegExp(`^(?:${spec.pattern})$`) : null;
    const out: string[] = [];
    let clamped = false;
    for (let item of items) {
      if (spec.maxLength && item.length > spec.maxLength) {
        item = item.slice(0, spec.maxLength);
        clamped = true;
      }
      if (pattern && !pattern.test(item))
        return { value: null, reason: spec.patternHint ?? "pattern" };
      out.push(item);
    }
    return { value: out.join(","), clamped };
  }
  return { value: text };
}
