import { translate } from "@/i18n/runtime";
import type { ReportDocument } from "./contracts.gen";
import type { ExplorerTool } from "./explorer-data";
import { isDatasetBinding, type ExplorerBinding } from "./explorer-source";







export function buildReportDocument(tool: ExplorerTool, binding: ExplorerBinding): ReportDocument {
  if (tool === "graphic" && !isDatasetBinding(binding))
    throw new Error(translate("host:m_e28fdf4eddf7"));
  return { kind: tool, binding, config: null };
}
