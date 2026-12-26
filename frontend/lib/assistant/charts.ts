import type { ChartSpec } from "@/lightdash/adapter";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { artifactFromPart } from "./artifacts";
import { parseReceipt, type Receipt } from "./receipt";
import type { UiPart } from "./tool-groups";






export type ChartVersion = {
  toolCallId: string;
  chartId: string;
  version: number;
  queryId: string;
  spec: ChartSpec;
};

export type AssistantIndex = {

  charts: Map<string, ChartVersion[]>;

  queries: Map<string, NativeQueryRequest>;

  receipts: Map<string, Receipt>;

  artifacts: Map<string, string>;
};

export const EMPTY_INDEX: AssistantIndex = {
  charts: new Map(),
  queries: new Map(),
  receipts: new Map(),
  artifacts: new Map(),
};

const QUERY_PART = "tool-cube_query";
const COMPARE_PART = "tool-cube_compare";
const CHART_PART = "tool-make_chart";


export const isQueryPart = (part: UiPart) => part.type === QUERY_PART || part.type === COMPARE_PART;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;







export function queryIdOf(part: UiPart): string {
  const output = asRecord(part.output);
  const id = output?.queryId ?? output?.query_id;
  return typeof id === "string" && id ? id : String(part.toolCallId);
}








export function queryRequestOf(part: UiPart): NativeQueryRequest | null {
  const fromOutput = asRecord(part.output)?.request;
  const source = part.type === COMPARE_PART ? fromOutput : (asRecord(fromOutput) ?? part.input);
  const request = asRecord(source);
  if (!request) return null;


  const query = asRecord(request.query);
  if (query && ("responseFormat" in query || "compareShape" in query)) {
    const { responseFormat: _format, compareShape: _shape, ...rest } = query;
    return { ...request, query: rest } as unknown as NativeQueryRequest;
  }
  return request as unknown as NativeQueryRequest;
}

export function buildIndex(messages: { role?: string; parts: UiPart[] }[]): AssistantIndex {
  const charts = new Map<string, ChartVersion[]>();
  const queries = new Map<string, NativeQueryRequest>();
  const receipts = new Map<string, Receipt>();
  const artifacts = new Map<string, string>();
  let artifact: ReturnType<typeof artifactFromPart>;
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "text") {

        const receipt = message.role === "user" ? parseReceipt(String(part.text ?? "")) : null;
        if (receipt) receipts.set(receipt.call, receipt);
      } else if ((artifact = artifactFromPart(part))) {
        artifacts.set(artifact.id, artifact.title);
      } else if (isQueryPart(part)) {
        const request = queryRequestOf(part);
        if (request) queries.set(queryIdOf(part), request);
      } else if (part.type === CHART_PART && part.state === "output-available") {
        const output = asRecord(part.output);
        const input = asRecord(part.input);

        const chart = asRecord(output?.chart) ?? asRecord(input?.chart);
        if (!output || !chart) continue;
        const chartId = String(output.chart_id ?? "");
        if (!chartId) continue;
        const list = charts.get(chartId) ?? [];
        list.push({
          toolCallId: String(part.toolCallId),
          chartId,
          version: Number(output.version ?? 1),
          queryId: String(output.query_id ?? ""),
          spec: chart as unknown as ChartSpec,
        });
        charts.set(chartId, list);
      }
    }
  }
  for (const list of charts.values()) list.sort((a, b) => a.version - b.version);
  return { charts, queries, receipts, artifacts };
}





export function indexKey(index: AssistantIndex): string {
  return JSON.stringify([
    [...index.charts],
    [...index.queries],
    [...index.receipts],
    [...index.artifacts],
  ]);
}


export function repairMessage(chartId: string, error: string): string {
  return `刚才那张图（chart_id: ${chartId}）渲染失败了：${error}\n请修正规格后再调用 make_chart（沿用同一个 chart_id）。`;
}
