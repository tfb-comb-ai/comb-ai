import { translate } from "@/i18n/runtime";














function split(value: string): { sign: string; int: string; frac: string } | null {
  const text = value.trim();
  if (!/^[+-]?\d*(\.\d*)?$/.test(text) || text === "" || text === "+" || text === "-") {
    return null;
  }
  const sign = text.startsWith("-") ? "-" : "";
  const unsigned = text.replace(/^[+-]/, "");
  const [rawInt = "", rawFrac = ""] = unsigned.split(".");
  return { sign, int: rawInt === "" ? "0" : rawInt, frac: rawFrac };
}


function group(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}







function fit(frac: string, scale: number): string {
  if (scale <= 0) return "";
  return frac.length >= scale ? frac.slice(0, scale) : frac.padEnd(scale, "0");
}

export interface AmountOptions {

  scale?: number | null;

  grouping?: boolean;

  placeholder?: string;
}








export function formatAmount(
  value: string | number | null | undefined,
  options: AmountOptions = {},
): string {
  const { scale = null, grouping = true, placeholder = "—" } = options;
  if (value === null || value === undefined || value === "") return placeholder;



  const parts = split(typeof value === "number" ? String(value) : value);
  if (parts === null) return String(value);

  const { sign, int } = parts;
  let frac = parts.frac;
  if (scale === null) {
    frac = frac.replace(/0+$/, "");
  } else {
    frac = fit(frac, scale);
  }

  const head = grouping ? group(int) : int;
  const body = frac === "" ? head : `${head}.${frac}`;

  if (sign === "-" && /^[0,]*(\.0*)?$/.test(body)) return body;
  return sign + body;
}


export function formatCount(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const parts = split(String(value));
  if (parts === null) return String(value);
  return parts.sign + group(parts.int);
}






export function formatPercent(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const parts = split(value);
  if (parts === null) return String(value);
  const int = `${parts.int}${parts.frac.slice(0, 2).padEnd(2, "0")}`.replace(/^0+(?=\d)/, "");
  return `${formatAmount(`${parts.sign}${int}.${parts.frac.slice(2)}`, { scale: 2 })}%`;
}





export function formatCell(
  value: unknown,
  type: string,
  options: { scale?: number | null; percent?: boolean } = {},
): string {
  if (value === null || value === undefined) return "—";
  if (options.percent) return formatPercent(String(value));
  if (type === "decimal") return formatAmount(value as string, { scale: options.scale ?? null });
  if (type === "integer") return formatCount(value as string | number);
  if (type === "timestamp") return formatInstant(String(value));
  return String(value);
}


export const DEFAULT_TIMEZONE = "Asia/Shanghai";



export const COMMON_TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Singapore",
  "Asia/Tokyo",
  "UTC",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
];






let displayTimezone = DEFAULT_TIMEZONE;
export const getDisplayTimezone = () => displayTimezone;

export function setDisplayTimezone(timezone: string): void {
  displayTimezone = timezone;
}














export function formatInstant(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: displayTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}


export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: displayTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}


export function formatRelative(value: string | null | undefined, now = Date.now()): string {
  if (!value) return "—";
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return value;
  const minutes = Math.floor((now - then) / 60000);
  if (minutes < 1) return translate("common:justNow");
  if (minutes < 60) return translate("common:minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate("common:hoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return translate("common:daysAgo", { count: days });
  return formatInstant(value);
}







export function formatVersionId(versionId: string | null | undefined): string {
  if (!versionId) return "—";
  const m = /^v(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})\d*$/.exec(versionId);
  if (!m) return versionId;
  const [, y, mo, d, h, mi, s] = m;
  return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
}


export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size < 10 && unit > 0 ? size.toFixed(1) : Math.round(size)} ${units[unit]}`;
}
