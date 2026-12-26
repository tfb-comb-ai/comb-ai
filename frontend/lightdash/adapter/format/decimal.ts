/* SHUZI-PATCH








 */
import type { CustomFormat } from "@lightdash/common";

const DECIMAL = /^-?\d+(\.\d+)?$/;


const COMPACT: Record<string, [number, string]> = {
  thousands: [3, "K"],
  K: [3, "K"],
  thousand: [3, "K"],
  millions: [6, "M"],
  M: [6, "M"],
  million: [6, "M"],
  billions: [9, "B"],
  B: [9, "B"],
  billion: [9, "B"],
  trillions: [12, "T"],
  T: [12, "T"],
  trillion: [12, "T"],
  // SHUZI-PATCH
  bai: [2, "百"],
  qian: [3, "千"],
  wan: [4, "万"],
  baiwan: [6, "百万"],
  qianwan: [7, "千万"],
  yi: [8, "亿"],
  wanyi: [12, "万亿"],
};


export function shift(value: string, digits: number): string {
  const negative = value.startsWith("-");
  const [int, frac = ""] = (negative ? value.slice(1) : value).split(".");
  const scale = frac.length + digits;
  let all = int + frac;
  let out: string;
  if (scale <= 0) out = all + "0".repeat(-scale);
  else {
    all = all.padStart(scale + 1, "0");
    out = `${all.slice(0, all.length - scale)}.${all.slice(all.length - scale)}`;
  }
  return (negative ? "-" : "") + out.replace(/^0+(?=\d)/, "");
}

function autoCompact(value: string, chinese = false): [number, string] | undefined {
  const digits = value.replace(/^-/, "").split(".")[0].replace(/^0+/, "").length;


  const units: Record<number, string> = chinese
    ? { 8: "yi", 6: "baiwan", 4: "wan", 3: "qian", 2: "bai" }
    : { 12: "T", 9: "B", 6: "M", 3: "K" };
  const magnitude = Object.keys(units)
    .map(Number)
    .sort((a, b) => b - a)
    .find((m) => digits > m);
  return magnitude === undefined ? undefined : COMPACT[units[magnitude]];
}



const LOCALE: Record<string, string | undefined> = {
  default: undefined,
  commaPeriod: "en-US",
  periodComma: "de-DE",
  spacePeriod: "en-US",
  noSeparatorPeriod: "en-US",
  apostrophePeriod: "en-US",
};

function render(value: string, format: CustomFormat | undefined, extra: Intl.NumberFormatOptions) {
  const round = format?.round;



  const fraction =
    typeof round === "number" && round >= 0
      ? { minimumFractionDigits: round, maximumFractionDigits: round }
      : extra.style === "currency"
        ? {}
        : { maximumFractionDigits: 3 };
  const separator: string = format?.separator ?? "default";
  const text = new Intl.NumberFormat(LOCALE[separator], {
    roundingMode: "trunc",
    signDisplay: "negative",
    useGrouping: separator !== "noSeparatorPeriod",
    ...fraction,
    ...extra,
  }).format(value as unknown as number);
  if (separator === "spacePeriod") return text.replace(/,/g, " ");
  if (separator === "apostrophePeriod") return text.replace(/,/g, "'");
  return text;
}


export function isExactFloatString(value: string): boolean {
  if (!DECIMAL.test(value)) return false;
  const norm = (s: string) =>
    s
      .replace(/^(-?)0+(?=\d)/, "$1")
      .replace(/(\.\d*?)0+$/, "$1")
      .replace(/\.$/, "");
  return norm(String(Number(value))) === norm(value);
}

export function formatDecimal(value: unknown, format?: CustomFormat): string | undefined {
  const text = typeof value === "bigint" ? value.toString() : value;
  if (typeof text !== "string" || !DECIMAL.test(text)) return undefined;
  const type: string = format?.type ?? "default";
  switch (type) {
    case "default":
      return render(text, undefined, {});
    case "id":
      return text;
    case "percent":
      return `${render(shift(text, -2), format, {})}%`;
    case "number":
    case "currency": {
      const compactKey = format?.compact as string | undefined;
      const isAuto = compactKey === "auto" || compactKey === "autoZh";
      const compact = compactKey
        ? isAuto
          ? autoCompact(text, compactKey === "autoZh")
          : COMPACT[compactKey]
        : undefined;
      if (compactKey && !isAuto && !compact) return undefined;
      const scaled = compact ? shift(text, compact[0]) : text;
      const body =
        type === "currency"
          ? render(scaled, format, { style: "currency", currency: format?.currency || "CNY" })
          : render(scaled, format, {});
      const withUnit = body + (compact?.[1] ?? "");
      return type === "number"
        ? `${format?.prefix ?? ""}${withUnit}${format?.suffix ?? ""}`
        : withUnit;
    }
    default:
      return undefined;
  }
}
