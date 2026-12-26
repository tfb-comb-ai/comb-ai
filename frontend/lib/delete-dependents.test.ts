import { describe, expect, it } from "vitest";

import type { CodeResourceRef } from "./contracts.gen";
import { collectDependents, deletionRank, describeRefs } from "./delete-dependents";

const ref = (kind: CodeResourceRef["kind"], code: string, name = code): CodeResourceRef => ({
  kind,
  code,
  name,
});

describe("删除前的依赖", () => {
  it("合并各自的下游、去掉要删的自己，按“用别人的先删”排好", () => {

    const found = collectDependents(
      [
        { kind: "dataset", code: "ds" },
        { kind: "model", code: "m" },
      ],
      [
        [ref("model", "m"), ref("chart", "c", "月度业绩快报"), ref("dashboard", "d", "总览")],
        [ref("chart", "c", "月度业绩快报"), ref("dashboard", "d", "总览")],
      ],
    );
    expect(found.map((r) => `${r.kind}:${r.code}`)).toEqual(["dashboard:d", "chart:c"]);
  });

  it("被用的排在后面：报表 < 模型 < 工作流 < 数据集 < 表资产", () => {
    const kinds = ["table", "dataset", "workflow", "model", "chart", "dashboard"];
    expect([...kinds].sort((a, b) => deletionRank(a) - deletionRank(b))).toEqual([
      "dashboard",
      "chart",
      "model",
      "workflow",
      "dataset",
      "table",
    ]);
  });

  it("名单写名字，没有名字写编码；太长只列前几项", () => {
    const refs = [ref("chart", "c1", "月度业绩快报"), ref("model", "m1", "")];
    expect(describeRefs(refs)).toContain("「月度业绩快报」");
    expect(describeRefs(refs)).toContain("「m1」");
    const many = Array.from({ length: 10 }, (_, i) => ref("chart", `c${i}`));
    expect(describeRefs(many, 3)).toMatch(/\(\+7\)$/);
  });
});
