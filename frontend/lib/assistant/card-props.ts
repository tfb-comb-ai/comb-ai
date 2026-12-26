




import type { NativeQueryRequest } from "@/lib/contracts.gen";
import type { PageComponent } from "@/lib/page-kit";

export type PropSpec = {
  name: string;
  type: "string" | "number" | "boolean" | "enum" | "field" | "fields" | "list";
  label?: string;
  description?: string;
  required?: boolean;
  default?: unknown;
  enum?: string[];

  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  pattern?: string;
  patternHint?: string;

  of?: string;
};

export type CardProps = {

  key: string;

  name: string;
  props: PropSpec[];

  values: Record<string, string>;

  queries: string[];

  members: Record<string, string[]>;
};

const RAW = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const TAG =
  /<([a-zA-Z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
const ATTR = /\s+([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const QUERIES = /<script\b[^>]*\bid\s*=\s*["']sz-queries["'][^>]*>([\s\S]*?)<\/script\s*>/i;

const unescape = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

function attrsOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of text.matchAll(ATTR))
    out[match[1]!.toLowerCase()] = unescape(match[2] ?? match[3] ?? match[4] ?? "");
  return out;
}


function cardAttrs(html: string, card: string): Record<string, string> | null {
  const masked = html.replace(RAW, (raw) => " ".repeat(raw.length));
  for (const match of masked.matchAll(TAG)) {
    const attrs = attrsOf(match[2] ?? "");
    if (attrs["data-card"] === card) return attrs;
  }
  return null;
}

export function declaredQueries(html: string): Record<string, string[]> {
  const found = QUERIES.exec(html);
  if (!found) return {};
  try {
    const parsed: unknown = JSON.parse(found[1]!);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [name, declaration] of Object.entries(parsed as Record<string, unknown>)) {
      const query = (declaration as { request?: { query?: Record<string, unknown> } } | null)
        ?.request?.query;
      const list = (key: string) =>
        Array.isArray(query?.[key])
          ? (query![key] as unknown[]).filter((m): m is string => typeof m === "string")
          : [];
      const times = Array.isArray(query?.timeDimensions)
        ? (query!.timeDimensions as { dimension?: unknown }[])
            .map((time) => time?.dimension)
            .filter((m): m is string => typeof m === "string")
        : [];
      out[name] = [...list("measures"), ...list("dimensions"), ...times];
    }
    return out;
  } catch {
    return {};
  }
}


export function cardProps(
  html: string,
  card: string,
  components: PageComponent[],
): CardProps | null {
  const attrs = cardAttrs(html, card);
  const key = attrs?.["data-sz"];
  if (!attrs || !key) return null;
  const component = components.find((c) => `${c.id}@${c.version}` === key);
  if (!component?.props) return null;
  const values: Record<string, string> = {
    "card-title": attrs["data-card-title"] ?? "",
    col: /(?:^|\s)sz-col-(\d{1,2})(?:\s|$)/.exec(attrs["class"] ?? "")?.[1] ?? "",
  };
  for (const prop of component.props) values[prop.name] = attrs[`data-${prop.name}`] ?? "";
  const members = declaredQueries(html);
  return {
    key,
    name: component.name ?? key,
    props: component.props,
    values,
    queries: Object.keys(members),
    members,
  };
}


export function changedProps(
  before: Record<string, string>,
  after: Record<string, string>,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [name, value] of Object.entries(after)) {
    const next = value.trim();
    if (next !== (before[name] ?? "").trim()) out[name] = next === "" ? null : next;
  }
  return out;
}


export function shownValue(spec: PropSpec, value: string): string {
  if (value !== "") return value;
  return spec.default == null ? "" : String(spec.default);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const hasParam = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.some(hasParam)
    : isRecord(value)
      ? "$param" in value || Object.values(value).some(hasParam)
      : false;


function withoutParams(filters: unknown): unknown[] {
  if (!Array.isArray(filters)) return [];
  return filters.flatMap((item): unknown[] => {
    if (!isRecord(item)) return [];
    for (const group of ["and", "or"] as const)
      if (Array.isArray(item[group])) {
        const kept = withoutParams(item[group]);
        return kept.length ? [{ ...item, [group]: kept }] : [];
      }
    return hasParam(item) ? [] : [item];
  });
}





export function declaredRequest(html: string, name: string): NativeQueryRequest | null {
  const found = QUERIES.exec(html);
  if (!found || !name) return null;
  try {
    const parsed: unknown = JSON.parse(found[1]!);
    const request = isRecord(parsed) && isRecord(parsed[name]) ? parsed[name].request : null;
    if (
      !isRecord(request) ||
      typeof request.model_id !== "string" ||
      typeof request.view !== "string"
    )
      return null;
    const query = isRecord(request.query) ? { ...request.query } : {};
    if (Array.isArray(query.filters)) query.filters = withoutParams(query.filters);
    if (Array.isArray(query.timeDimensions))
      query.timeDimensions = query.timeDimensions.map((time: unknown) => {
        if (!isRecord(time) || !hasParam(time.dateRange)) return time;
        const { dateRange: _drop, ...rest } = time;
        return rest;
      });
    return { ...request, query } as unknown as NativeQueryRequest;
  } catch {
    return null;
  }
}


export function declaredRequestOfCard(html: string, card: string): NativeQueryRequest | null {
  const query = cardAttrs(html, card)?.["data-query"];
  return query ? declaredRequest(html, query) : null;
}
