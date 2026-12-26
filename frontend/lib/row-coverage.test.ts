import { describe, expect, it } from "vitest";

import type { CodeRowCoverage, SemanticModelDraft } from "./contracts.gen";
import {
  ambiguityLines,
  coverageKey,
  coverageLine,
  coverageStale,
  tableLabels,
} from "./row-coverage";

const draft = {
  id: "m",
  name: "m",
  native: {
    cubes: [
      { name: "fact", title: "事实表" },
      { name: "orphan" },
      { name: "t_99b9b9abadbc4688a00c0873bcf9af56", title: "日历表" },
    ],
  },
} as unknown as SemanticModelDraft;

const result = (views: CodeRowCoverage["views"]): CodeRowCoverage => ({ model: "m", views });
const label = (member: string) => `«${member}»`;

describe("coverageLine", () => {
  it("受管控：带规则名和被筛成员的显示名", () => {
    const line = coverageLine(
      result([{ view: "v", status: "ok", policy_name: "按园区", member: "dim_park.park_code" }]),
      "v",
      draft,
      label,
    );
    expect(line).toEqual({ kind: "ok", policy: "按园区", member: "«dim_park.park_code»" });
  });

  it("几条规则：全都受管控才合起来说；有一条连不到就说那一条", () => {
    const ok = { view: "v", status: "ok" as const, policy_name: "按园区", member: "a.x" };
    const two = { view: "v", status: "ok" as const, policy_name: "按区域", member: "b.y" };
    expect(coverageLine(result([ok, two]), "v", draft, label)).toEqual({
      kind: "ok",
      policy: "按园区、按区域",
      member: "«a.x»、«b.y»",
    });
    const bad = { ...two, status: "unreachable" as const, unreachable_tables: ["orphan"] };
    expect(coverageLine(result([ok, bad]), "v", draft, label)?.kind).toBe("unreachable");
  });

  it("连不到：列出全部的表（显示名优先），带 Cube 的原话", () => {
    const line = coverageLine(
      result([
        {
          view: "v",
          status: "unreachable",
          member: "company.id",
          unreachable_tables: ["fact", "orphan", "t_99b9b9abadbc4688a00c0873bcf9af56"],
          message: "Can't find join path",
        },
      ]),
      "v",
      draft,
      label,
    );
    expect(line).toEqual({
      kind: "unreachable",
      member: "«company.id»",
      tables: ["事实表", "orphan", "日历表"],
      detail: "Can't find join path",
    });
  });

  it("说不出是哪张表时表清单为空", () => {
    const line = coverageLine(
      result([{ view: "v", status: "unreachable", member: "company.id" }]),
      "v",
      draft,
      label,
    );
    expect(line).toMatchObject({ kind: "unreachable", tables: [] });
  });

  it("不受限、没选、检查没跑通", () => {
    const all = result([
      { view: "a", status: "unrestricted" },
      { view: "b", status: "unset" },
      { view: "c", status: "error", message: "boom" },
    ]);
    expect(coverageLine(all, "a", draft, label)).toEqual({ kind: "unrestricted" });
    expect(coverageLine(all, "b", draft, label)).toEqual({ kind: "unset" });
    expect(coverageLine(all, "c", draft, label)).toEqual({ kind: "error", message: "boom" });
  });

  it("没探过任何一张表：单独一个状态，不是「受管控」", () => {
    const line = coverageLine(
      result([{ view: "v", status: "nothing_to_check" }]),
      "v",
      draft,
      label,
    );
    expect(line).toEqual({ kind: "nothing" });
  });

  it("结果里没有这个视图（没对下游开放 / 检查之后才建）：没有这一行", () => {
    expect(coverageLine(result([]), "v", draft, label)).toBeNull();
    expect(coverageLine(undefined, "v", draft, label)).toBeNull();
  });
});

describe("coverageStale", () => {
  const run = { key: coverageKey("c1\n[]", "null"), result: result([]) };
  const host = { dirty: false, key: "c1\n[]" };

  it("还没检查过不算过期", () => {
    expect(coverageStale(undefined, host, "null")).toBe(false);
  });

  it("定义和行权限选择都没变：不过期", () => {
    expect(coverageStale(run, host, "null")).toBe(false);
  });

  it("有没保存的修改 / 已保存的文件版本变了：过期", () => {
    expect(coverageStale(run, { ...host, dirty: true }, "null")).toBe(true);
    expect(coverageStale(run, { dirty: false, key: "c1\n[1]" }, "null")).toBe(true);
    expect(coverageStale(run, { dirty: false, key: "c2\n[]" }, "null")).toBe(true);
  });

  it("环境里的行权限选择变了：过期（定义没动也一样）", () => {
    expect(coverageStale(run, host, '{"unrestricted":true}')).toBe(true);
  });
});

describe("tableLabels", () => {
  it("标题优先，没有标题用技术名，不认识的表原样给", () => {
    expect(tableLabels(draft, ["fact", "orphan", "ghost"])).toEqual(["事实表", "orphan", "ghost"]);
  });
});

describe("到被筛表有多条路径", () => {
  it("每张表一段，表名换成显示名，路径之间用 / 隔开", () => {
    const draft = {
      id: "m",
      name: "m",
      native: {
        cubes: [
          { name: "contract", title: "合同" },
          { name: "dim_park", title: "园区" },
          { name: "building" },
        ],
      },
    } as unknown as Parameters<typeof ambiguityLines>[2];
    const result = {
      model: "m",
      views: [
        {
          view: "v",
          status: "ok",
          ambiguous: {
            contract: [
              ["contract", "dim_park"],
              ["contract", "building", "dim_park"],
            ],
          },
        },
      ],
    } as unknown as Parameters<typeof ambiguityLines>[0];
    expect(ambiguityLines(result, "v", draft)).toEqual(["合同 → 园区 / 合同 → building → 园区"]);
    expect(ambiguityLines(result, "other", draft)).toEqual([]);
  });
});
