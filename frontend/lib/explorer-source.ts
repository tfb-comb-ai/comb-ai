import { translate } from "@/i18n/runtime";
import type {
  DatasetBinding,
  NativeQueryResult,
  QueryResult,
  SemanticViewBinding,
} from "./contracts.gen";
import { fetchCompleteResult, type ExplorerIdentity, type ExplorerTool } from "./explorer-data";
import { buildNativeQuery } from "./native-query";



export const EXPLORER_MAX_ROWS = 100000;


export type ExplorerBinding = SemanticViewBinding | DatasetBinding;






export function isDatasetBinding(binding: ExplorerBinding): binding is DatasetBinding {
  return binding.kind === "dataset";
}

type Run = (path: string, body: unknown) => Promise<QueryResult | NativeQueryResult>;

export async function fetchExplorerResult(
  binding: ExplorerBinding,
  run: Run,
  signal: AbortSignal,


  reportId?: string,
): Promise<QueryResult> {
  if (isDatasetBinding(binding))
    return run("/table-data/rows", {
      dataset_id: binding.dataset_id,
      version: binding.version,
      limit: EXPLORER_MAX_ROWS,
      ...(reportId ? { report_id: reportId } : {}),
    }) as Promise<QueryResult>;
  const view = binding.model.members.find((m) => m.name === binding.view_name);
  if (!view) throw new Error(translate("host:m_730c087c006e"));
  return fetchCompleteResult(
    buildNativeQuery({
      modelId: binding.model.id,
      view: binding.view_name,
      releaseId: binding.model.release_id,
      measures: view.measures.map((m) => m.name),
      dimensions: view.dimensions.map((d) => d.name),
    }),
    (q) => run("/query", q) as Promise<NativeQueryResult>,
    signal,
    EXPLORER_MAX_ROWS,
  );
}





export function sourceHint(binding: ExplorerBinding): string {
  return isDatasetBinding(binding)
    ? translate("host:m_7ba2fb3c986d")
    : translate("host:m_22a0490744d7");
}

export function sourceLabel(binding: ExplorerBinding): string {
  return isDatasetBinding(binding)
    ? translate("host:m_001480be2e47", { v0: binding.dataset_id })
    : `${binding.model.name} / ${binding.view_name}`;
}




export function explorerIdentity(
  binding: ExplorerBinding,
  tool: ExplorerTool,
  fields?: string[],
): ExplorerIdentity {
  if (isDatasetBinding(binding))
    return {
      tool,
      model: binding.dataset_id,
      artifact: binding.version ?? "current",
      view: "",
      fields: fields ?? [],
    };
  const view = binding.model.members.find((m) => m.name === binding.view_name);
  return {
    tool,
    model: binding.model.id,
    artifact: binding.model.artifact_id,
    view: binding.view_name,
    fields: fields ?? (view ? [...view.dimensions, ...view.measures].map((f) => f.name) : []),
  };
}
