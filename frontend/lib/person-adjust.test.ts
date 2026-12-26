import { describe, expect, it } from "vitest";

import type { DataAccessOverrideOut, EffectiveViewAccess } from "./contracts.gen";
import {
  batchItems,
  diffVsGroups,
  groupsOnly,
  startFromGroups,
  type ViewChoice,
} from "./person-adjust";

const F = ["v.a", "v.b", "v.c"];
const eff = (over: Partial<EffectiveViewAccess>): EffectiveViewAccess => ({
  view: "v",
  source: "groups",
  accessible: true,
  readable_fields: [],
  masked_fields: [],
  hidden_fields: [],
  groups: [],
  ...over,
});
const saved = (over: Partial<DataAccessOverrideOut>): DataAccessOverrideOut => ({
  id: "dao_1",
  space_id: "s",
  user_id: "u",
  model: "m",
  view: "v",
  field_mode: "include",
  fields: ["v.a"],
  masked: [],
  denied: false,
  revision: 3,
  updated_by: "x",
  ...over,
});

describe("startFromGroups", () => {
  it("全部可读 → all", () => {
    expect(startFromGroups("m", eff({ readable_fields: F }), F)).toEqual({
      model: "m",
      view: "v",
      field_mode: "all",
      fields: [],
      masked: [],
    });
  });
  it("部分 → include，不展示数值的带上", () => {
    expect(
      startFromGroups("m", eff({ readable_fields: ["v.a"], masked_fields: ["v.c"] }), F),
    ).toEqual({ model: "m", view: "v", field_mode: "include", fields: ["v.a"], masked: ["v.c"] });
  });
  it("全给了但有不展示数值的 → all + masked", () => {
    expect(
      startFromGroups("m", eff({ readable_fields: ["v.a", "v.b"], masked_fields: ["v.c"] }), F),
    ).toMatchObject({ field_mode: "all", fields: [], masked: ["v.c"] });
  });
});

describe("diffVsGroups", () => {
  it("可查看 > 不展示数值 > 不可用，逐字段比", () => {
    const groups = eff({ readable_fields: ["v.a"], masked_fields: ["v.b"] });

    const draft = {
      model: "m",
      view: "v",
      field_mode: "all" as const,
      fields: [],
      masked: ["v.a"],
    };
    expect(diffVsGroups(draft, groups, F)).toEqual({ more: 2, less: 1 });
  });
  it("一样就是 0 / 0", () => {
    const groups = eff({ readable_fields: F });
    expect(diffVsGroups(startFromGroups("m", groups, F), groups, F)).toEqual({ more: 0, less: 0 });
  });
});

describe("groupsOnly", () => {
  it("没有个人设置的原样返回", () => {
    const e = eff({ readable_fields: ["v.a"] });
    expect(groupsOnly(e)).toBe(e);
  });
  it("有个人设置的取后端给的访问组并集", () => {
    const got = groupsOnly(
      eff({
        source: "override",
        readable_fields: [],
        group_accessible: true,
        group_readable_fields: ["v.b", "v.c"],
        group_masked_fields: ["v.a"],
      }),
    );
    expect(got).toMatchObject({
      source: "groups",
      accessible: true,
      readable_fields: ["v.b", "v.c"],
      masked_fields: ["v.a"],
    });
    expect(
      diffVsGroups({ model: "m", view: "v", field_mode: "all", fields: [], masked: [] }, got, F),
    ).toEqual({ more: 1, less: 0 });
  });
  it("有个人设置、没有组给 → 不可用", () => {
    expect(groupsOnly(eff({ source: "override", group_accessible: false }))).toMatchObject({
      source: "none",
      accessible: false,
    });
  });
});

describe("batchItems", () => {
  const all = { model: "m", view: "v", field_mode: "all" as const, fields: [], masked: [] };
  const choice = (over: Partial<ViewChoice>): ViewChoice => ({
    model: "m",
    view: "v",
    action: "inherit",
    draft: all,
    revision: 0,
    ...over,
  });
  it("原来没有记录的跟随访问组不交", () => {
    expect(batchItems([choice({})], [])).toEqual([]);
  });
  it("原来有记录、改回跟随 → inherit 带版本", () => {
    expect(batchItems([choice({ revision: 3 })], [saved({})])).toEqual([
      { model: "m", view: "v", action: "inherit", expected_revision: 3 },
    ]);
  });
  it("和已存一样的不交（字段只换顺序也算一样）", () => {
    const s = saved({ fields: ["v.a", "v.b"] });
    const draft = { ...all, field_mode: "include" as const, fields: ["v.b", "v.a"] };
    expect(batchItems([choice({ action: "set", draft, revision: 3 })], [s])).toEqual([]);
    expect(
      batchItems([choice({ action: "deny", revision: 3 })], [saved({ denied: true })]),
    ).toEqual([]);
  });
  it("新的单独设置 / 不可用交上去", () => {
    const draft = { ...all, field_mode: "include" as const, fields: ["v.a"], masked: ["v.b"] };
    expect(
      batchItems(
        [choice({ action: "set", draft }), choice({ view: "w", action: "deny", revision: 2 })],
        [saved({ view: "w", revision: 2 })],
      ),
    ).toEqual([
      {
        model: "m",
        view: "v",
        action: "set",
        field_mode: "include",
        fields: ["v.a"],
        masked: ["v.b"],
        expected_revision: 0,
      },
      { model: "m", view: "w", action: "deny", expected_revision: 2 },
    ]);
  });
});
