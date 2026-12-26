import type { ChartConfig } from "@/components/ui/chart";












export function chartTheme(config: ChartConfig): { color: string[] } {
  return {
    color: Object.keys(config).map(
      (key, index) => config[key].color ?? `var(--chart-${index + 1})`,
    ),
  };
}




export const CHART_PALETTE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];
