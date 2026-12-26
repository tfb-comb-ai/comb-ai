import type { Ref } from "react";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import type { ChartSpec } from "./spec";

export type InlineChartState = "loading" | "ready" | "empty" | "error";


export type InlineChartHandle = {
  toPng(): Promise<Blob>;

  toCsv(): Blob;
  toXlsx(): Blob;
  table(): { columns: { id: string; label: string }[]; rows: Record<string, string>[] };
};

export type LightdashInlineChartProps = {

  request: NativeQueryRequest;
  chart: ChartSpec;

  height?: number;

  onState?: (
    state: InlineChartState,
    message?: string,
    detail?: { forbidden: boolean; gone?: boolean },
  ) => void;
  chartRef?: Ref<InlineChartHandle>;
};
