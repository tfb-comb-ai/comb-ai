import { describe, expect, it } from "vitest";

import {
  fieldsReady,
  groupUsage,
  joinMembers,
  problemLabel,
  problemOf,
  restricted,
  publicCubeCandidates,
  uncoveredViews,
  splitMembers,
  switchMode,
} from "./data-access";

describe("数据范围的名单", () => {
  it("拆成人和用户组两栏，合回去去重", () => {
    const members = joinMembers(["u1", "u1", "u2"], ["g1"]);
    expect(members).toEqual([
      { kind: "user", id: "u1" },
      { kind: "user", id: "u2" },
      { kind: "group", id: "g1" },
    ]);
    expect(splitMembers(members)).toEqual({ users: ["u1", "u2"], groups: ["g1"] });
    expect(splitMembers(undefined)).toEqual({ users: [], groups: [] });
  });
});

describe("能设成不按行权限过滤的表", () => {
  const native = {
    cubes: [
      { name: "dim_park", dimensions: [{}] },
      { name: "dim_month", dimensions: [{}] },
      { name: "fact", measures: [{ name: "amount" }] },
      { name: "empty_measures", measures: [] },
    ],
  };
  it("只要没有度量的表，不含被筛的那张", () => {
    expect(publicCubeCandidates(native, "dim_park.park_code")).toEqual([
      "dim_month",
      "empty_measures",
    ]);
    expect(publicCubeCandidates(null, "x.y")).toEqual([]);
  });
});

describe("换选择方式", () => {
  it("带上按访问组控制视图；换到不受限去掉不按行权限过滤的表", () => {
    const prev = { policy_id: "rp", member: "p.c", public_cubes: ["m"], view_access: true };
    expect(switchMode(prev, { unrestricted: true })).toEqual({
      unrestricted: true,
      view_access: true,
      public_cubes: undefined,
    });
    expect(switchMode(prev, { policy_id: "rp2", member: "" })).toEqual({
      policy_id: "rp2",
      member: "",
      view_access: true,
      public_cubes: ["m"],
    });
    expect(switchMode(prev, undefined)).toBeUndefined();
  });
});

describe("访问组里视图的字段", () => {
  const v = { model: "m", view: "lease" };
  it("只给这些字段至少勾一个（不展示数值的也算）才能保存", () => {
    expect(fieldsReady([{ ...v, field_mode: "include", fields: [] }])).toBe(false);
    expect(fieldsReady([{ ...v, field_mode: "include", fields: ["area"] }])).toBe(true);
    expect(fieldsReady([{ ...v, field_mode: "include", fields: [], masked: ["rent"] }])).toBe(true);
    expect(fieldsReady([v])).toBe(true);
  });
  it("限了字段或有不展示数值的标“部分字段”", () => {
    expect(restricted(v)).toBe(false);
    expect(restricted({ ...v, masked: ["rent"] })).toBe(true);
    expect(restricted({ ...v, field_mode: "exclude", fields: ["rent"] })).toBe(true);
  });
});

describe("用户组被数据范围用到哪里", () => {
  it("列出包含它的访问组、把它放进「看全部的人」的规则；只点名的人不算", () => {
    const usage = groupUsage(
      "g1",
      [
        { id: "a", name: "园区经理", members: [{ kind: "group", id: "g1" }] },
        { id: "b", name: "租务", members: [{ kind: "user", id: "g1" }] },
      ],
      [
        { id: "r", name: "园区权限", unrestricted_members: [{ kind: "group", id: "g1" }] },
        { id: "s", name: "别的", unrestricted_members: null },
      ],
    );
    expect(usage).toEqual({
      accessGroups: [{ id: "a", name: "园区经理" }],
      rules: [{ id: "r", name: "园区权限" }],
    });
  });
});

describe("uncoveredViews", () => {
  const native = {
    views: [{ name: "a" }, { name: "b" }, { name: "hidden", public: false }],
  };
  it("开了视图与字段权限时，没有任何访问组包含的对外视图谁都用不了", () => {
    const groups = [
      {
        views: [
          { model: "m", view: "a" },
          { model: "other", view: "b" },
        ],
      },
    ];
    expect(uncoveredViews(native, "m", groups)).toEqual(["b"]);
  });
  it("一个访问组都没有：全部对外视图都列出来，不公开的不算", () => {
    expect(uncoveredViews(native, "m", [])).toEqual(["a", "b"]);
  });
});

describe("失效的授权", () => {
  it("按模型 + 视图找到说明，ok 的不标", () => {
    const problems = [
      { model: "m", view: "v", status: "model_retired" as const, missing_fields: [] },
      { model: "m", view: "w", status: "fields_missing" as const, missing_fields: ["a", "b"] },
    ];
    expect(problemOf(problems, { model: "m", view: "v" })?.status).toBe("model_retired");
    expect(problemOf(problems, { model: "x", view: "v" })).toBeUndefined();
    expect(problemLabel(problemOf(problems, { model: "m", view: "w" }))).toContain("a、b");
    expect(problemLabel({ status: "ok", missing_fields: [] })).toBeNull();
    expect(problemLabel(undefined)).toBeNull();
  });
});
