import { describe, expect, it, vi } from "vitest";
import {
  EXPLORER_MAX_ROWS,
  explorerIdentity,
  fetchExplorerResult,
  sourceHint,
  sourceLabel,
} from "./explorer-source";
import type { QueryResult } from "./contracts.gen";

const result = (rows: unknown[][]): QueryResult => ({
  columns: [{ name: "a", label: "a", type: "decimal", role: "dimension" }],
  rows: rows as never,
  next_cursor: null,
  version: "v1",
  execution_time_ms: 1,
});

describe("fetchExplorerResult", () => {
  it("数据表绑定打的是 /table-data/rows，不碰 /query", async () => {
    const run = vi.fn(async () => result([["1.10"]]));
    await fetchExplorerResult(
      { kind: "dataset", dataset_id: "fact", version: null },
      run,
      new AbortController().signal,
    );
    expect(run).toHaveBeenCalledWith(
      "/table-data/rows",
      expect.objectContaining({ dataset_id: "fact", limit: EXPLORER_MAX_ROWS }),
    );
  });

  it("打开已保存的报表时带上报表编号：物理表按报表授权读（空间角色重划 2026-11-24）", async () => {
    const run = vi.fn(async () => result([["1.10"]]));
    const binding = { kind: "dataset" as const, dataset_id: "fact", version: null };
    await fetchExplorerResult(binding, run, new AbortController().signal, "report-1");
    expect(run).toHaveBeenCalledWith(
      "/table-data/rows",
      expect.objectContaining({ dataset_id: "fact", report_id: "report-1" }),
    );

    await fetchExplorerResult(binding, run, new AbortController().signal);
    expect(run).toHaveBeenLastCalledWith(
      "/table-data/rows",
      expect.not.objectContaining({ report_id: expect.anything() }),
    );
  });

  it("Cube 绑定打的是 /query，带上 view 的全部维度和度量", async () => {
    const run = vi.fn(async () => ({
      data: [{ "main.region": "华东", "main.amount": "1.10" }],
      annotation: {
        dimensions: { "main.region": { type: "string" } },
        measures: { "main.amount": { type: "number" } },
      },
      release_id: "r1",
      snapshot_set_id: "a".repeat(64),
    }));
    await fetchExplorerResult(
      {
        kind: "cube",
        model: {
          id: "m1",
          name: "估值",
          release_id: "r1",
          artifact_id: "a1",
          semantic_revision: "a".repeat(64),
          views: ["main"],
          members: [
            {
              name: "main",
              dimensions: [{ name: "region", label: "区域", type: "string" }],
              measures: [{ name: "amount", label: "金额", type: "decimal" }],
            },
          ],
        },
        view_name: "main",
      },
      run,
      new AbortController().signal,
    );
    expect(run).toHaveBeenCalledWith(
      "/query",
      expect.objectContaining({
        model_id: "m1",
        release_id: "r1",
        view: "main",
        query: expect.objectContaining({
          dimensions: ["main.region"],
          measures: ["main.amount"],
        }),
      }),
    );
  });

  it("Cube 绑定的视图不存在时报错，不静默拿空结果", async () => {
    const run = vi.fn(async () => result([]));
    await expect(
      fetchExplorerResult(
        {
          kind: "cube",
          model: {
            id: "m1",
            name: "估值",
            release_id: "r1",
            artifact_id: "a1",
            semantic_revision: "a".repeat(64),
            views: [],
            members: [],
          },
          view_name: "不存在",
        },
        run,
        new AbortController().signal,
      ),
    ).rejects.toThrow(/视图不在模型的公开字段中/);
    expect(run).not.toHaveBeenCalled();
  });

  it("上限是 10 万行且不新造配置", () => {
    expect(EXPLORER_MAX_ROWS).toBe(100000);
  });
});

describe("数据来源提示", () => {
  it("Cube 绑定要讲清楚粒度不是原始明细", () => {
    const hint = sourceHint({
      kind: "cube",
      model: {
        id: "m",
        name: "估值",
        release_id: "r1",
        artifact_id: "a",
        semantic_revision: "b".repeat(64),
        views: [],
        members: [],
      },
      view_name: "main",
    });
    expect(hint).toContain("模型结果粒度");
    expect(hint).toContain("不代表原始明细");
  });

  it("数据表绑定要讲清楚没有经过指标口径", () => {
    const hint = sourceHint({ kind: "dataset", dataset_id: "fact", version: null });
    expect(hint).toContain("物理明细");
    expect(hint).toContain("未经指标口径");
  });

  it("标题按绑定显示来源而不是永远显示模型名", () => {
    expect(sourceLabel({ kind: "dataset", dataset_id: "fact_valuation", version: null })).toBe(
      "数据表 fact_valuation",
    );
  });
});

describe("explorerIdentity", () => {
  it("数据表绑定的 view 恒为空、artifact 落到 current", () => {
    expect(
      explorerIdentity({ kind: "dataset", dataset_id: "fact", version: null }, "graphic"),
    ).toEqual({
      tool: "graphic",
      model: "fact",
      artifact: "current",
      view: "",
      fields: [],
    });
  });

  it("钉死版本的数据表绑定用那个版本号做 artifact", () => {
    expect(
      explorerIdentity({ kind: "dataset", dataset_id: "fact", version: "v1" }, "graphic").artifact,
    ).toBe("v1");
  });

  it("Cube 绑定不传 fields 时自动从 view 推导", () => {
    const identity = explorerIdentity(
      {
        kind: "cube",
        model: {
          id: "m1",
          name: "估值",
          release_id: "r1",
          artifact_id: "a1",
          semantic_revision: "a".repeat(64),
          views: ["main"],
          members: [
            {
              name: "main",
              dimensions: [{ name: "region", label: "区域", type: "string" }],
              measures: [{ name: "amount", label: "金额", type: "decimal" }],
            },
          ],
        },
        view_name: "main",
      },
      "perspective",
    );
    expect(identity).toEqual({
      tool: "perspective",
      model: "m1",
      artifact: "a1",
      view: "main",
      fields: ["region", "amount"],
    });
  });
});
