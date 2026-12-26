import { describe, expect, it } from "vitest";

import type { PerfFinding } from "@/lib/contracts.gen";

import { findingText, layerName, severityName, t, tryText } from "./text";

const finding = (rule: string, params: PerfFinding["params"] = {}): PerfFinding => ({
  rule,
  severity: "medium",
  layer: "database",
  action: "none",
  params,
});

describe("文案：每个键在中文目录里都有译文", () => {
  it("所有文案函数都能出字，没有退回原始键、没有剩下的占位符", () => {
    for (const [name, fn] of Object.entries(t)) {
      const text = (fn as (...args: string[]) => string)("甲", "乙", "丙");
      expect(text, name).not.toMatch(/^m_[0-9a-f]{12}$/);
      expect(text, name).not.toContain("{{");
    }
  });
});

describe("findingText：按规则出文案，用参数填数", () => {
  it("后端 perf_rules 的每条规则都有自己的文案", () => {
    const cases: [PerfFinding, string][] = [
      [finding("nested_loop_explosion", { rows_removed: 1234567 }), "1,234,567"],
      [finding("nested_loop_explosion", { join_rows: 200000000 }), "200,000,000"],
      [
        finding("misestimate", {
          node_type: "Hash Join",
          plan_rows: 3,
          actual_rows: 120000,
          relation: "lease",
        }),
        "「lease」",
      ],
      [finding("spill_to_disk", { node_type: "Sort", space_kb: 2048 }), "排序写到了磁盘"],
      [finding("spill_to_disk", { node_type: "Hash", batches: 8 }), "8 批"],
      [finding("large_seq_scan", { rows: 5000000, time_share: 0.874, relation: "fact" }), "87%"],
      [finding("unbounded_time_range", { dimensions: "v.a,v.b", database_ms: 9000 }), "v.a, v.b"],
      [finding("large_result", { rows: 90000 }), "90,000"],
      [finding("cube_queue_wait", { queue_ms: 4000, cube_ms: 5000 }), "80%"],
      [finding("cube_compile", { cube_meta_ms: 3500 }), "3.5 s"],
      [finding("slow_network", { ms: 2000, share: 0.6 }), "网络传输用了 2.0 s，占总耗时的 60%"],
      [finding("slow_render", { ms: 1500, share: 0.55 }), "渲染用了 1.5 s"],
    ];
    for (const [item, expected] of cases) expect(findingText(item), item.rule).toContain(expected);
  });

  it("平台 / Cube 层面的结论写明“不是你的模型写错了”", () => {
    for (const item of [
      finding("nested_loop_explosion", { rows_removed: 2000000 }),
      finding("cube_queue_wait", { queue_ms: 4000, cube_ms: 5000 }),
      finding("cube_compile", { cube_meta_ms: 3500 }),
    ])
      expect(findingText(item), item.rule).toContain("不是你的模型写错了");
  });

  it("缺参数不出 NaN / undefined", () => {
    for (const rule of ["misestimate", "large_seq_scan", "cube_queue_wait", "slow_render"]) {
      const text = findingText(finding(rule));
      expect(text, rule).not.toMatch(/NaN|undefined/);
    }
  });

  it("认不出的规则（后端比界面新）老实说不认识，不猜", () => {
    expect(findingText(finding("brand_new_rule"))).toContain("brand_new_rule");
  });
});

describe("名字与试跑说明", () => {
  it("层名、严重度、试跑内容", () => {
    expect(layerName("database")).toBe("查询库执行");
    expect(severityName("high")).toBe("严重");
    expect(tryText({ kind: "limit", limit: 5000 })).toBe("只取前 5,000 行");
    expect(
      tryText({ kind: "time_range", dims: ["v.a"], range: ["2025-11-05", "2026-11-04"] }),
    ).toBe("日期范围 2025-11-05 至 2026-11-04");
    expect(tryText({ kind: "granularity", dim: "v.d", from: "day", to: "week" })).toContain("week");
  });
});
