



export type TurnUsage = {
  input_tokens?: number;
  output_tokens?: number;
  requests?: number;
  cost?: string | null;
  currency?: string | null;
};


export const trimDecimal = (value: string): string =>
  value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;


export function costText(usage: TurnUsage | null | undefined): string | null {
  if (!usage?.cost) return null;
  return `${trimDecimal(usage.cost)} ${usage.currency ?? ""}`.trim();
}
