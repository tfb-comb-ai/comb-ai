import { formatAmount } from "./format";










export function formatDecimal(
  value: string | null | undefined,
  { digits = 2, currency = "" }: { digits?: number; currency?: string } = {},
): string {
  const text = formatAmount(value, { scale: digits });
  if (!currency || text === "—") return text;

  return text.startsWith("-") ? `-${currency}${text.slice(1)}` : `${currency}${text}`;
}
