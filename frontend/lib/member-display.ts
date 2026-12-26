import { translate } from "@/i18n/runtime";






const UNITS = [
  "autoZh",
  "auto",
  "qian",
  "wan",
  "baiwan",
  "yi",
  "thousands",
  "millions",
  "billions",
];

export const displayUnits = (): [string, string][] => [
  ["none", translate("host:m_3be9bf13138e")],
  ["autoZh", translate("host:m_f65ee40d7357")],
  ["auto", translate("host:m_b9565f681729")],
  ["qian", "千"],
  ["wan", "万"],
  ["baiwan", "百万"],
  ["yi", "亿"],
  ["thousands", "K"],
  ["millions", "M"],
  ["billions", "B"],
];

type WithMeta = { meta?: Record<string, unknown> | null };

export function displayOf(member: WithMeta): { decimals?: number; unit?: string } {
  const meta = member.meta ?? {};
  const out: { decimals?: number; unit?: string } = {};
  const decimals = meta.decimals;
  if (typeof decimals === "number" && Number.isInteger(decimals) && decimals >= 0 && decimals <= 10)
    out.decimals = decimals;
  if (typeof meta.unit === "string" && UNITS.includes(meta.unit)) out.unit = meta.unit;
  return out;
}


export function withDisplay(
  member: WithMeta,
  patch: { decimals?: number | null; unit?: string | null },
): { meta: Record<string, unknown> | undefined } {
  const next: Record<string, unknown> = { ...(member.meta ?? {}) };
  for (const key of ["decimals", "unit"] as const) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  return { meta: Object.keys(next).length ? next : undefined };
}
