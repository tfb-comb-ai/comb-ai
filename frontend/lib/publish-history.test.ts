import { describe, expect, it } from "vitest";

import type { CodePublishRecord } from "./contracts.gen";
import { canRestore, canSeeHistory, changeSummary, recordStatus } from "./publish-history";

const record = (over: Partial<CodePublishRecord> = {}): CodePublishRecord => ({
  id: "c1",
  title: "调整收入口径",
  created_by: "u1",
  created_by_name: "张三",
  merged_by: "u1",
  merged_by_name: "张三",
  merged_at: "2026-10-22T10:00:00Z",
  merge_commit: "a".repeat(40),
  changes: [],
  changed_total: 0,
  live: false,
  deployment: null,
  ...over,
});
const deployment = (status: string) =>
  ({
    id: "d1",
    commit: "a".repeat(40),
    kind: "deploy",
    status,
    phase: "compile",
    error: "",
    created_by: "u",
    created_at: "2026-10-22T10:00:00Z",
    started_at: null,
    finished_at: null,
  }) as never;

describe("recordStatus：发布记录上的上线状态", () => {
  it("已上线只看 live，不看部署状态（部署成功但上线没追上不报喜）", () => {
    expect(recordStatus(record({ live: true }))).toBe("live");
    expect(recordStatus(record({ live: false, deployment: deployment("succeeded") }))).toBe(
      "deploying",
    );
  });
  it("失败和取消都算上线失败", () => {
    expect(recordStatus(record({ deployment: deployment("failed") }))).toBe("failed");
    expect(recordStatus(record({ deployment: deployment("cancelled") }))).toBe("failed");
  });
  it("环境要审批：等批准上线", () => {
    expect(recordStatus(record({ deployment: deployment("pending") }))).toBe("waiting");
  });
  it("排队 / 进行中 / 还没有部署记录（之后才追上）都算上线中", () => {
    expect(recordStatus(record({ deployment: deployment("queued") }))).toBe("deploying");
    expect(recordStatus(record({ deployment: deployment("running") }))).toBe("deploying");
    expect(recordStatus(record())).toBe("deploying");
  });
  it("已上线优先于失败（之后的部署把它带上线了）", () => {
    expect(recordStatus(record({ live: true, deployment: deployment("failed") }))).toBe("live");
  });
});

describe("changeSummary：一行里写几项资源", () => {
  const change = (code: string, name = code) => ({
    kind: "dataset",
    code,
    name,
    status: "modified" as const,
  });
  it("最多三个名字，其余折成“另有 N 项”（按总数算，不是按列表长度）", () => {
    const summary = changeSummary(
      record({
        changes: [change("a", "甲"), change("b", "乙"), change("c", "丙"), change("d")],
        changed_total: 12,
      }),
    );
    expect(summary).toEqual({ names: ["甲", "乙", "丙"], more: 9 });
  });
  it("名字是空的用编码；没有折叠项 more 是 0", () => {
    expect(changeSummary(record({ changes: [change("a", "")], changed_total: 1 }))).toEqual({
      names: ["a"],
      more: 0,
    });
  });
});

describe("权限：谁能看发布记录、谁能撤销", () => {
  it("任何代码权限都能看，没有就看不到（侧栏不出现）", () => {
    for (const action of ["code.view", "code.edit", "code.review", "code.admin"])
      expect(canSeeHistory([action])).toBe(true);
    expect(canSeeHistory(["reports.view"])).toBe(false);
    expect(canSeeHistory(undefined)).toBe(false);
  });
  it("撤销要编辑权限以上，只读不行", () => {
    expect(canRestore(["code.view"])).toBe(false);
    for (const action of ["code.edit", "code.review", "code.admin"])
      expect(canRestore(["reports.view", action])).toBe(true);
  });
});
