
import type { PublishedSemanticModel } from "@/lib/contracts.gen";

export const MODEL: PublishedSemanticModel = {
  id: "valuation",
  name: "估值模型",
  semantic_revision: "rev1",
  views: ["asset_view"],
  release_id: "rel1",
  artifact_id: "art1",
  members: [
    {
      name: "asset_view",
      title: "资产估值",
      description: "按资产的估值结果",
      measures: [
        {
          name: "book_value",
          label: "账面价值",
          type: "number",
          agg_type: "sum",
          format: "currency",
          description: "期末",
        },
        {
          name: "asset_count",
          label: "资产数",
          type: "number",
          agg_type: "count",
          format: null,
          description: "",
        },
        {
          name: "avg_rate",
          label: "平均利率",
          type: "number",
          agg_type: "avg",
          format: "percent",
          description: "",
        },
      ],
      dimensions: [
        {
          name: "asset_name",
          label: "资产名称",
          type: "string",
          description: "",
          format: null,
          agg_type: null,
        },
        {
          name: "valuation_date",
          label: "估值日",
          type: "time",
          description: "",
          format: null,
          agg_type: null,
        },
        {
          name: "is_active",
          label: "有效",
          type: "boolean",
          description: "",
          format: null,
          agg_type: null,
        },
      ],
    },
  ],
};
