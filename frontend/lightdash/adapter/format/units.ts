/* SHUZI-PATCH





 */
import type { CustomFormat } from "@lightdash/common";
import { getLocale } from "@/i18n/runtime";

const CHINESE_COMPACT = new Set([
  "bai",
  "qian",
  "wan",
  "baiwan",
  "qianwan",
  "yi",
  "wanyi",
  "autoZh",
]);

const UNITS: Record<string, string> = {
  "元/平方米": " CNY/sqm",
  平方米: " sqm",
  千瓦时: " kWh",
  千瓦: " kW",
  立方米: " m³",
  吨: " t",
  "千瓦时/平方米": " kWh/sqm",
  "千克/平方米": " kg/sqm",
  分钟: " min",
  小时: " h",
  年: " yrs",
  倍: "x",
  "单/人": "/person",
  单: "",
  笔: "",
  件: "",
  只: "",
  个: "",
  份: "",
  人: "",
  分: "",
};

export function localUnits(format: CustomFormat | undefined): CustomFormat | undefined {
  if (!format || getLocale().startsWith("zh")) return format;
  const compact = format.compact as string | undefined;
  const suffix = format.suffix;
  const zhCompact = compact !== undefined && CHINESE_COMPACT.has(compact);
  const yuan = format.type === "number" && suffix === "元";
  const unit = suffix !== undefined && Object.hasOwn(UNITS, suffix);
  if (!zhCompact && !yuan && !unit) return format;
  const next: Record<string, unknown> = { ...format };
  if (zhCompact) {

    next.compact = "auto";
    next.round = Math.max(format.round ?? 2, 2);
  }

  if (yuan) {
    next.prefix = `${format.prefix ?? ""}CN¥`;
    next.suffix = undefined;
  } else if (unit) next.suffix = UNITS[suffix!];
  return next as unknown as CustomFormat;
}
