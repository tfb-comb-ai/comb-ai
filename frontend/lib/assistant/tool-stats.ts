import type { ToolStat } from "@/lib/assistant.gen";

export type ToolStatRow = {
  tool: string;
  calls: number;
  failures: number;

  rate: string;

  top: string;
};


export function toolStatRows(
  stats: ToolStat[],
  classLabel: (group: string) => string,
): ToolStatRow[] {
  return stats.map((stat) => ({
    tool: stat.tool,
    calls: stat.calls,
    failures: stat.failures,
    rate: `${((stat.calls ? stat.failures / stat.calls : 0) * 100).toFixed(1)}%`,
    top: Object.entries(stat.classes)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 2)
      .map(([group, count]) => `${classLabel(group)} ${count}`)
      .join("、"),
  }));
}
