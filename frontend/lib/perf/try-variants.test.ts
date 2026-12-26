import { describe, expect, it } from "vitest";

import type { NativeQueryRequest, PerfFinding } from "@/lib/contracts.gen";

import {
  applyTry,
  coarser,
  defaultRange,
  granularityVariant,
  limitVariant,
  timeRangeVariant,
  TRY_LIMIT,
  tryPlanFor,
  usesComputedColumns,
} from "./try-variants";

const req = (): NativeQueryRequest => ({
  model_id: "m",
  view: "v",
  query: {
    measures: ["v.rent"],
    timeDimensions: [
      { dimension: "v.cur_month" },
      { dimension: "v.prev_month" },
      { dimension: "v.signed_at", granularity: "day", dateRange: "last year" },
    ],
    limit: 100000,
  },
});
const finding = (patch: Partial<PerfFinding>): PerfFinding => ({
  rule: "x",
  severity: "high",
  layer: "database",
  action: "none",
  params: {},
  ...patch,
});

describe("变体是纯函数：不改原请求", () => {
  it("时间范围只加给列出的时间维度", () => {
    const r = req();
    const before = JSON.stringify(r);
    const v = timeRangeVariant(r, ["v.cur_month"], ["2026-01-01", "2026-10-31"]);
    expect(v.query.timeDimensions).toContainEqual({
      dimension: "v.cur_month",
      dateRange: ["2026-01-01", "2026-10-31"],
    });
    expect(v.query.timeDimensions).toContainEqual({ dimension: "v.prev_month" });
    expect(r.query.timeDimensions).not.toBe(v.query.timeDimensions);
    expect(JSON.stringify(r)).toBe(before);
  });

  it("行数上限", () => {
    const r = req();
    expect(limitVariant(r, 5000).query.limit).toBe(5000);
    expect(r.query.limit).toBe(100000);
  });

  it("粒度只改指定的时间维度", () => {
    const r = req();
    const v = granularityVariant(r, "v.signed_at", "month");
    expect(v.query.timeDimensions).toContainEqual({
      dimension: "v.signed_at",
      granularity: "month",
      dateRange: "last year",
    });
    expect(v.query.timeDimensions![0]).toEqual({ dimension: "v.cur_month" });
    expect(r.query.timeDimensions![2].granularity).toBe("day");
  });
});

describe("变体和原请求不共用任何引用：下游怎么改都碰不到原请求", () => {
  it("三种变体都是深拷贝", () => {
    const r = req();
    r.query.filters = [{ member: "v.region", operator: "equals", values: ["a"] }];
    const before = JSON.stringify(r);
    const variants = [
      timeRangeVariant(r, ["v.cur_month"], ["2026-01-01", "2026-10-31"]),
      limitVariant(r, 10),
      granularityVariant(r, "v.signed_at", "month"),
    ];
    for (const v of variants) {
      v.query.measures!.push("v.extra");
      (v.query.filters![0].values as string[]).push("b");
      v.query.timeDimensions![1].dateRange = "today";
      expect(v.query.filters).not.toBe(r.query.filters);
    }
    expect(JSON.stringify(r)).toBe(before);
  });
});

describe("coarser：粗一级", () => {
  it("day → week → month → quarter → year → 没有了", () => {
    expect(coarser("day")).toBe("week");
    expect(coarser("week")).toBe("month");
    expect(coarser("month")).toBe("quarter");
    expect(coarser("quarter")).toBe("year");
    expect(coarser("year")).toBeNull();
    expect(coarser("fortnight")).toBeNull();
    expect(coarser(null)).toBeNull();
  });
});

describe("defaultRange：最近 12 个月，止于今天", () => {
  it("2026-11-04 → 2025-11-05 至 2026-11-04", () => {
    expect(defaultRange(new Date(2026, 10, 4))).toEqual(["2025-11-05", "2026-11-04"]);
  });
});

describe("tryPlanFor：诊断结论 → 一键试跑的内容", () => {
  it("缺日期范围：时间维度取结论里列的、且确实在请求里的；默认最近 12 个月", () => {
    const plan = tryPlanFor(
      finding({
        action: "try_time_range",
        params: { dimensions: "v.cur_month,v.prev_month,v.gone", database_ms: 9000 },
      }),
      req(),
      new Date(2026, 10, 4),
    );
    expect(plan).toEqual({
      kind: "time_range",
      dims: ["v.cur_month", "v.prev_month"],
      range: ["2025-11-05", "2026-11-04"],
    });
    const variant = applyTry(req(), plan!);
    expect(variant.query.timeDimensions![1]).toEqual({
      dimension: "v.prev_month",
      dateRange: ["2025-11-05", "2026-11-04"],
    });
  });

  it("列出的时间维度一个都不在请求里：没有可试的", () => {
    expect(
      tryPlanFor(finding({ action: "try_time_range", params: { dimensions: "v.gone" } }), req()),
    ).toBeNull();
  });

  it("结果行数过大：只取前 5000 行；本来就不超过就没有可试的", () => {
    const plan = tryPlanFor(finding({ action: "try_limit", params: { rows: 90000 } }), req());
    expect(plan).toEqual({ kind: "limit", limit: TRY_LIMIT });
    expect(TRY_LIMIT).toBe(5000);
    expect(applyTry(req(), plan!).query.limit).toBe(5000);
    const small = req();
    small.query.limit = 2000;
    expect(tryPlanFor(finding({ action: "try_limit" }), small)).toBeNull();
  });

  it("粒度过细：第一个还能变粗的时间维度粗一级；都不能就没有", () => {
    const plan = tryPlanFor(finding({ action: "try_granularity" }), req());
    expect(plan).toEqual({ kind: "granularity", dim: "v.signed_at", from: "day", to: "week" });
    expect(applyTry(req(), plan!).query.timeDimensions![2].granularity).toBe("week");
    const flat = req();
    flat.query.timeDimensions = [{ dimension: "v.signed_at", granularity: "year" }];
    expect(tryPlanFor(finding({ action: "try_granularity" }), flat)).toBeNull();
  });

  it("别的动作（交给助手、联系管理员、只陈述）没有一键试跑", () => {
    for (const action of ["ask_assistant", "contact_admin", "none"] as const)
      expect(tryPlanFor(finding({ action }), req())).toBeNull();
  });
});

describe("usesComputedColumns：带回试查询会丢列的请求", () => {
  it("overlay（自定义指标）或 post（表计算）任何一个有，就是；都没有不是", () => {
    expect(usesComputedColumns(req())).toBe(false);
    expect(usesComputedColumns({ ...req(), overlay: { measures: [] } } as NativeQueryRequest)).toBe(
      true,
    );
    expect(
      usesComputedColumns({ ...req(), post: { calculations: [] } } as NativeQueryRequest),
    ).toBe(true);
    expect(
      usesComputedColumns({
        ...req(),
        join: { table: "t", on: [{ member: "v.store", column: "store" }] },
      } as unknown as NativeQueryRequest),
    ).toBe(true);
  });
});
