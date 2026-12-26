import { describe, expect, it } from "vitest";

import type { TransformStep } from "./contracts.gen";
import { columnsAt, shifted, summarizeStep } from "./transform-steps";

const step = (kind: TransformStep["kind"], rest: Partial<TransformStep> = {}): TransformStep => ({
  kind,
  enabled: true,
  ...rest,
});

const UPSTREAM = ["bu", "account", "amount", "year"];

describe("columnsAt", () => {
  it("第一步看到的就是上游的列", () => {
    expect(columnsAt([step("filter")], 0, UPSTREAM)).toEqual(UPSTREAM);
  });

  it("聚合之后只剩分组列和指标名——这正是下一步要选的东西", () => {
    const steps = [
      step("aggregate", {
        columns: ["bu"],
        measures: [
          { func: "sum", column: "amount", alias: "金额" },
          { func: "count", column: "", alias: "" },
        ],
      }),
      step("sort"),
    ];

    expect(columnsAt(steps, 1, UPSTREAM)).toEqual(["bu", "金额", "count"]);
  });

  it("关掉的那一步不算数——它本来就不参与编译", () => {
    const steps = [
      step("select", { column_mode: "include", columns: ["bu"], enabled: false }),
      step("filter"),
    ];
    expect(columnsAt(steps, 1, UPSTREAM)).toEqual(UPSTREAM);
  });

  it("重命名之后用新名字，没提到的原样保留", () => {
    const steps = [step("rename", { rules: [{ source: "amount", target: "金额" }] }), step("sort")];
    expect(columnsAt(steps, 1, UPSTREAM)).toEqual(["bu", "account", "金额", "year"]);
  });

  it("排除列之后那几列就不该再出现在下拉里", () => {
    const steps = [step("select", { column_mode: "exclude", columns: ["year"] }), step("filter")];
    expect(columnsAt(steps, 1, UPSTREAM)).toEqual(["bu", "account", "amount"]);
  });

  it("连接之后猜不准，退回上游全集——宁可多列几个候选，也别把人要的那个藏起来", () => {
    const steps = [
      step("join", { input: "主体", on: [{ left: "bu", right: "id" }] }),
      step("sort"),
    ];
    expect(columnsAt(steps, 1, UPSTREAM)).toEqual(UPSTREAM);
  });

  it("过滤、排序、转类型不改列", () => {
    const steps = [
      step("filter"),
      step("sort"),
      step("cast", { casts: [{ column: "amount", type: "decimal" }] }),
      step("slice", { limit: 10 }),
      step("distinct"),
      step("compute", { column: "是否负数", expression: "amount < 0" }),
    ];
    expect(columnsAt(steps, 5, UPSTREAM)).toEqual(UPSTREAM);
    expect(columnsAt(steps, 6, UPSTREAM)).toEqual([...UPSTREAM, "是否负数"]);
  });
});

describe("summarizeStep", () => {
  it("每种步骤都说得出一句话——折叠着的时候全靠它", () => {
    const kinds: TransformStep["kind"][] = [
      "source",
      "filter",
      "distinct",
      "sort",
      "slice",
      "select",
      "rename",
      "cast",
      "compute",
      "aggregate",
      "join",
      "union",
    ];
    for (const kind of kinds) {
      expect(summarizeStep(step(kind)), kind).toBeTruthy();
    }
  });

  it("配了内容就说配了什么", () => {
    expect(
      summarizeStep(
        step("aggregate", { columns: ["bu"], measures: [{ func: "sum", column: "amount" }] }),
      ),
    ).toBe("按 bu 汇总 1 个指标");
    expect(summarizeStep(step("slice", { offset: 10, limit: 5 }))).toBe("跳过 10 行、取 5 行");
    expect(summarizeStep(step("union", { input: "去年", set_op: "except" }))).toBe(
      "和「去年」取差集",
    );
  });
});

describe("shifted", () => {

  const reorder = (n: number, from: number, to: number) => {
    const a = [...Array(n).keys()];
    a.splice(to, 0, ...a.splice(from, 1));
    return a;
  };

  it("每一步挪到每一个位置，落点都对得上真实的重排结果", () => {
    const n = 6;
    for (let from = 0; from < n; from += 1) {
      for (let to = 0; to < n; to += 1) {
        const after = reorder(n, from, to);
        for (let index = 0; index < n; index += 1) {
          expect(shifted(index, from, to), `${index} 在 ${from}→${to} 之后`).toBe(
            after.indexOf(index),
          );
        }
      }
    }
  });
});
