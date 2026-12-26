




import type { LogLine, LogStream } from "./contracts.gen";
import { getDisplayTimezone } from "./format";

export const RANGE_PRESETS = ["15m", "1h", "24h", "7d", "custom"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
const PRESET_MS: Record<Exclude<RangePreset, "custom">, number> = {
  "15m": 15 * 60_000,
  "1h": 3600_000,
  "24h": 24 * 3600_000,
  "7d": 7 * 24 * 3600_000,
};

export const MAX_SPAN_MS = 31 * 24 * 3600_000;
export const PAGE_SIZE = 100;


export const LEVELS = ["", "info", "warning", "error"] as const;
export type LevelFilter = (typeof LEVELS)[number];


export type LogForm = {
  stream: string;
  preset: RangePreset;

  customStart: string;
  customEnd: string;
  level: LevelFilter;
  event: string;
  problems: boolean;

  user: string;
  requestId: string;
  q: string;
};

export const DEFAULT_FORM: LogForm = {
  stream: "",
  preset: "1h",
  customStart: "",
  customEnd: "",
  level: "",
  event: "",
  problems: false,
  user: "",
  requestId: "",
  q: "",
};


export type LogQuery = Omit<LogForm, "preset" | "customStart" | "customEnd"> & {
  start: string;
  end: string;
};

export type FormError = "stream" | "missing" | "order" | "too_long";


export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function resolveForm(form: LogForm, now = Date.now()): LogQuery | { error: FormError } {
  if (!form.stream) return { error: "stream" };
  let start: number;
  let end: number;
  if (form.preset === "custom") {
    if (!form.customStart || !form.customEnd) return { error: "missing" };
    start = new Date(form.customStart).getTime();
    end = new Date(form.customEnd).getTime();
    if (Number.isNaN(start) || Number.isNaN(end)) return { error: "missing" };
    if (start >= end) return { error: "order" };
    if (end - start > MAX_SPAN_MS) return { error: "too_long" };
  } else {

    end = now + 1000;
    start = now - PRESET_MS[form.preset];
  }
  return {
    stream: form.stream,
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    level: form.level,
    event: form.event.trim(),
    problems: form.problems,
    user: form.user.trim(),
    requestId: form.requestId.trim(),
    q: form.q.trim(),
  };
}


export function searchPath(query: LogQuery, cursor?: string | null, limit = PAGE_SIZE): string {
  const params = new URLSearchParams({ stream: query.stream, start: query.start, end: query.end });
  if (query.level) params.set("level", query.level);
  if (query.event) params.set("event", query.event);
  if (query.problems) params.set("problems", "true");
  if (query.user) params.set("user", query.user);
  if (query.requestId) params.set("request_id", query.requestId);
  if (query.q) params.set("q", query.q);
  if (cursor) params.set("cursor", cursor);
  params.set("limit", String(limit));
  return `/admin/system-logs?${params}`;
}


export function sameForm(a: LogForm, b: LogForm): boolean {
  const key = (f: LogForm) =>
    JSON.stringify([
      f.stream,
      f.preset,
      f.preset === "custom" ? f.customStart : "",
      f.preset === "custom" ? f.customEnd : "",
      f.level,
      f.event.trim(),
      f.problems,
      f.user.trim(),
      f.requestId.trim(),
      f.q.trim(),
    ]);
  return key(a) === key(b);
}


export function hasFilters(query: LogQuery): boolean {
  return !!(
    query.level ||
    query.event ||
    query.problems ||
    query.user ||
    query.requestId ||
    query.q
  );
}

export type LineDetail = {

  fields: [string, string][];
  exception: string | null;

  raw: string | null;
};

export function lineDetail(line: LogLine): LineDetail {
  const raw = { fields: [], exception: null, raw: line.text };
  if (line.kind !== "json") return raw;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.text);
  } catch {
    return raw;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return raw;
  const fields: [string, string][] = [];
  let exception: string | null = null;
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (key === "exception" && typeof value === "string") {
      exception = value;
      continue;
    }
    fields.push([key, typeof value === "string" ? value : JSON.stringify(value, null, 2)]);
  }
  return { fields, exception, raw: null };
}

export function isAbnormal(line: LogLine): boolean {
  const level = (line.level ?? "").toLowerCase();
  return (
    level === "warning" || level === "error" || level === "critical" || (line.status ?? 0) >= 400
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n;
  let unit = "B";
  for (const u of units) {
    if (value < 1024) break;
    value /= 1024;
    unit = u;
  }
  const text = value >= 100 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
  return `${text} ${unit}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 10_000) return `${(Math.round(ms / 100) / 10).toFixed(1)} s`;
  return `${Math.round(ms / 1000)} s`;
}


export function formatLogTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: getDisplayTimezone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const ms = String(date.getUTCMilliseconds()).padStart(3, "0");
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}.${ms}`;
}


export function groupStreams(
  streams: readonly LogStream[],
): { service: string; streams: LogStream[] }[] {
  const groups = new Map<string, LogStream[]>();
  for (const s of streams) groups.set(s.service, [...(groups.get(s.service) ?? []), s]);
  const rank = (s: LogStream) => (s.name === `${s.service}.log` ? 0 : 1);
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "api" ? -1 : b === "api" ? 1 : a.localeCompare(b)))
    .map(([service, list]) => ({
      service,
      streams: [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)),
    }));
}

export function defaultStream(streams: readonly LogStream[]): string {
  return groupStreams(streams)[0]?.streams[0]?.id ?? "";
}
