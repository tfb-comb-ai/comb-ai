import type { ChatContextItem } from "@/lib/assistant.gen";
import { t } from "@/lib/assistant/text";


const REPORT_KINDS = new Set(["graphic", "perspective"]);






export const contextDisplayLabel = (item: ChatContextItem): string => {

  if (item.kind === "element") return t.contextElement(item.label);

  if (item.kind === "office") return item.label;
  const prefix =
    item.kind === "semantic_model" || item.kind === "model"
      ? t.contextSemanticModel()
      : item.kind === "view"
        ? t.contextView()
        : item.kind === "dataset"
          ? t.contextDataset()
          : item.kind === "table"
            ? t.contextTable()
            : item.kind === "workflow"
              ? t.contextWorkflow()
              : item.kind === "change"
                ? t.contextChange()
                : item.kind === "report" || REPORT_KINDS.has(item.kind)
                  ? t.contextReport()
                  : item.kind === "dataapp"
                    ? t.contextDataApp()
                    : item.kind === "chart"
                      ? t.chart()
                      : item.kind === "dashboard"
                        ? t.contextDashboard()
                        : item.kind;
  return `${prefix}·${item.label}`;
};

const INSTANCE_SUFFIX = /^(.+)__[0-9a-f]{8}$/;





export const codeOfInstance = (id: string): string => INSTANCE_SUFFIX.exec(id)?.[1] ?? id;
