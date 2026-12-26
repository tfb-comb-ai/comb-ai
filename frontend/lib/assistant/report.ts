








import type { ChartSpec } from "@/lightdash/adapter";

export type ReportSegment =
  | { kind: "markdown"; text: string }
  | { kind: "chart"; index: number; body: string }
  | { kind: "table"; index: number; body: string };

const BLOCKS = new Set(["chart", "table"]);


export function splitReport(content: string): ReportSegment[] {
  const segments: ReportSegment[] = [];
  let text: string[] = [];
  let index = 0;
  const flush = () => {
    const joined = text.join("\n");
    if (joined.trim()) segments.push({ kind: "markdown", text: joined });
    text = [];
  };
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const open = /^\s*```\s*([\w-]*)\s*$/.exec(line);
    if (!open) {
      text.push(line);
      continue;
    }
    const language = open[1]!.toLowerCase();
    let end = -1;
    for (let j = i + 1; j < lines.length; j++)
      if (lines[j]!.trim() === "```") {
        end = j;
        break;
      }
    if (end === -1) {

      text.push(...lines.slice(i));
      break;
    }
    if (BLOCKS.has(language)) {
      flush();
      index += 1;
      segments.push({
        kind: language as "chart" | "table",
        index,
        body: lines.slice(i + 1, end).join("\n"),
      });
    } else {
      text.push(...lines.slice(i, end + 1));
    }
    i = end;
  }
  flush();
  return segments;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const asObject = (body: string): Record<string, unknown> | string => {
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : "块的正文必须是 JSON 对象";
  } catch {
    return "块的正文不是合法 JSON";
  }
};

export function parseChartBlock(body: string): Parsed<{ queryId: string; chart: ChartSpec }> {
  const object = asObject(body);
  if (typeof object === "string") return { ok: false, error: object };
  if (typeof object.query_id !== "string" || !object.query_id)
    return { ok: false, error: "缺少 query_id" };
  if (!object.chart || typeof object.chart !== "object" || Array.isArray(object.chart))
    return { ok: false, error: "缺少 chart" };
  return { ok: true, value: { queryId: object.query_id, chart: object.chart as ChartSpec } };
}

export function parseTableBlock(
  body: string,
): Parsed<{ queryId: string; columns: string[] | undefined; limit: number | undefined }> {
  const object = asObject(body);
  if (typeof object === "string") return { ok: false, error: object };
  if (typeof object.query_id !== "string" || !object.query_id)
    return { ok: false, error: "缺少 query_id" };
  const { columns, limit } = object;
  if (
    columns !== undefined &&
    !(Array.isArray(columns) && columns.every((c) => typeof c === "string"))
  )
    return { ok: false, error: "columns 必须是字符串列表" };
  if (
    limit !== undefined &&
    !(Number.isInteger(limit) && (limit as number) >= 1 && (limit as number) <= 200)
  )
    return { ok: false, error: "limit 须是 1–200 的整数" };
  return {
    ok: true,
    value: {
      queryId: object.query_id,
      columns: columns as string[] | undefined,
      limit: limit as number | undefined,
    },
  };
}
