import { describe, expect, it } from "vitest";
import { buildReportDocument } from "./report-document";
import type { Binding } from "./contracts.gen";

describe("buildReportDocument", () => {
  it("可视化图表只出数据表绑定", () => {
    const doc = buildReportDocument("graphic", {
      kind: "dataset",
      dataset_id: "fact",
      version: null,
    });
    expect(doc).toEqual({
      kind: "graphic",
      binding: { kind: "dataset", dataset_id: "fact", version: null },
      config: null,
    });
  });

  it("交互式表格可以绑 Cube", () => {
    const model = {
      id: "m",
      name: "估值",
      release_id: "r1",
      artifact_id: "a",
      semantic_revision: "b".repeat(64),
      views: [],
      members: [],
    };
    const binding: Binding = { kind: "cube", model, view_name: "main" };
    const doc = buildReportDocument("perspective", binding);
    expect(doc.binding?.kind).toBe("cube");
    expect(doc.kind).toBe("perspective");
  });

  it("给可视化图表传 Cube 绑定直接抛错，不靠后端兜底", () => {
    const model = {
      id: "m",
      name: "估值",
      release_id: "r1",
      artifact_id: "a",
      semantic_revision: "b".repeat(64),
      views: [],
      members: [],
    };
    const binding: Binding = { kind: "cube", model, view_name: "main" };
    expect(() => buildReportDocument("graphic", binding)).toThrow(/只能绑定数据表/);
  });
});
