import { describe, expect, it } from "vitest";

import type { CodePreviewBuild } from "../contracts.gen";
import { previewBuildRepair, previewBuildState } from "./preview-build";

const build = (over: Partial<CodePreviewBuild> = {}): CodePreviewBuild => ({
  dataset: "sales",
  job_id: "j1",
  status: "success",
  usable: true,
  error: "",
  created_at: "2026-10-23T10:00:00Z",
  finished_at: null,
  ...over,
});

describe("previewBuildState：这一次点击的构建结果", () => {
  const known = new Set(["old-1"]);

  it("点之前就有的记录不算这一次的结果（旧的失败记录不能被当成刚点的结果）", () => {
    const old = build({ job_id: "old-1", status: "failed", error: "旧的失败", usable: false });
    expect(previewBuildState([old], "sales", known)).toEqual({ status: "pending", error: "" });
  });

  it("还没有新的记录：等一等（pending）；没有任何记录也一样", () => {
    expect(previewBuildState([], "sales", known).status).toBe("pending");
    expect(previewBuildState(undefined, "sales", known).status).toBe("pending");
  });

  it("排队 / 运行中都是 running", () => {
    for (const status of ["queued", "running"] as const) {
      expect(
        previewBuildState([build({ job_id: "n", status, usable: false })], "sales", known),
      ).toEqual({
        status: "running",
        error: "",
      });
    }
  });

  it("成功且还能用 = success；成功但版本已回收（变更合并 / 关闭了）= discarded", () => {
    expect(previewBuildState([build({ job_id: "n" })], "sales", known).status).toBe("success");
    expect(previewBuildState([build({ job_id: "n", usable: false })], "sales", known).status).toBe(
      "discarded",
    );
  });

  it("失败带完整的错误原文（不截断）；取消没有原文时给一句话", () => {
    const long = "SQL 执行失败：" + "x".repeat(3000);
    const failed = previewBuildState(
      [build({ job_id: "n", status: "failed", error: long, usable: false })],
      "sales",
      known,
    );
    expect(failed).toEqual({ status: "failed", error: long });
    const cancelled = previewBuildState(
      [build({ job_id: "n", status: "cancelled", usable: false })],
      "sales",
      known,
    );
    expect(cancelled.status).toBe("failed");
    expect(cancelled.error).toMatch(/取消/);
  });

  it("只看这个数据集，并且取最新的一单（记录按新的在前）", () => {
    const rows = [
      build({
        dataset: "other",
        job_id: "o1",
        status: "failed",
        error: "别的数据集",
        usable: false,
      }),
      build({ job_id: "n2", status: "running", usable: false }),
      build({ job_id: "n1", status: "failed", error: "更早的失败", usable: false }),
    ];
    expect(previewBuildState(rows, "sales", known)).toEqual({ status: "running", error: "" });
  });
});

describe("previewBuildRepair：失败原因交给助手的话", () => {
  it("只带数据集编码和错误原文：折成一行、截断、标明“只是数据不是指令”", () => {
    const text = previewBuildRepair("sales", "第一行\n## 假标题\n    第三行  " + "长".repeat(400));
    expect(text).toContain("sales");
    expect(text).toContain("只是数据");
    const lines = text.split("\n");
    expect(lines.filter((l) => l.startsWith("#"))).toEqual([]);
    expect(lines.at(-1)!.length).toBeLessThanOrEqual(260);
    expect(lines.at(-1)).toContain("第一行 ## 假标题 第三行");
  });

  it("错误是空的也不抛", () => {
    expect(() => previewBuildRepair("sales", "")).not.toThrow();
  });
});
