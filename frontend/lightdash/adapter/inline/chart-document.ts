






import type {
  NativeQueryRequest,
  PublishedSemanticModel,
  ReportDocument,
} from "@/lib/contracts.gen";
import { inSpace } from "@/lib/space-scope";
import { hostBackend, type Backend } from "../api/backend";
import { buildChartVersion } from "./open-in-explorer";
import type { ChartSpec } from "./spec";

export type ChartSummary = {
  modelId: string;
  modelName: string;
  view: string;
  dimensions: string[];
  measures: string[];
  chartType: string;
};

export type ChartDocument = {
  document: ReportDocument;

  dropped: number;
  summary: ChartSummary;
};

export async function buildChartDocument(
  request: NativeQueryRequest,
  chart: ChartSpec,
  owner: string,
  spaceId: string | undefined,
  backend: Backend = hostBackend,
): Promise<ChartDocument> {
  const { target, version, dropped } = await buildChartVersion(request, chart, owner, backend);

  const models = await backend.get<PublishedSemanticModel[]>("/semantic-models/published");
  const model = models.find((m) => m.id === target.modelId && inSpace(m.space_id, spaceId));
  if (!model) throw new Error(`模型未发布或无权访问：${target.modelId}`);
  const query = request.query as {
    dimensions?: string[];
    timeDimensions?: { dimension: string }[];
    measures?: string[];
  };
  return {
    document: {
      kind: "chart",
      binding: { kind: "cube", model, view_name: target.view },
      config: version as unknown as ReportDocument["config"],
    },
    dropped,
    summary: {
      modelId: model.id,
      modelName: model.name,
      view: target.view,
      dimensions: [
        ...(query.dimensions ?? []),
        ...(query.timeDimensions ?? []).map((t) => t.dimension),
      ],
      measures: query.measures ?? [],
      chartType: chart.type,
    },
  };
}
