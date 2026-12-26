import { describe, expect, it } from "vitest";

import {
  checkedFields,
  filterTree,
  modelState,
  toggleFieldIn,
  toggleHideValue,
  toggleView,
  viewState,
} from "./access-tree";
import type { AccessCatalogModel, AccessGroupView } from "./contracts.gen";

const MEMBERS = ["company", "contract_no", "tenant_id", "amount"];
const v = (extra: Partial<AccessGroupView> = {}): AccessGroupView => ({
  model: "m",
  view: "lease",
  ...extra,
});

describe("视图节点的三态", () => {
  it("all / include / exclude / 未选", () => {
    expect(viewState(undefined, MEMBERS)).toBe("off");
    expect(viewState(v({ field_mode: "all" }), MEMBERS)).toBe("on");
    expect(viewState(v(), MEMBERS)).toBe("on");
    expect(viewState(v({ field_mode: "include", fields: MEMBERS }), MEMBERS)).toBe("on");
    expect(viewState(v({ field_mode: "include", fields: ["amount"] }), MEMBERS)).toBe("partial");

    expect(viewState(v({ field_mode: "include", fields: [], masked: ["amount"] }), MEMBERS)).toBe(
      "partial",
    );
    expect(viewState(v({ field_mode: "exclude", fields: ["tenant_id"] }), MEMBERS)).toBe("partial");
    expect(viewState(v({ field_mode: "exclude", fields: [] }), MEMBERS)).toBe("on");
    expect(viewState(v({ field_mode: "exclude", fields: MEMBERS }), MEMBERS)).toBe("off");
  });
  it("exclude 按实际可见算勾选", () => {
    expect(checkedFields(v({ field_mode: "exclude", fields: ["tenant_id"] }), MEMBERS)).toEqual([
      "company",
      "contract_no",
      "amount",
    ]);
  });
});

describe("勾视图", () => {
  it("勾上 = 全部字段（保留已有的不展示数值），取消 = 移出", () => {
    const views = [v({ field_mode: "include", fields: ["company"], masked: ["amount"] })];
    expect(toggleView(views, "m", "lease", true)).toEqual([
      v({ field_mode: "all", fields: [], masked: ["amount"] }),
    ]);
    expect(toggleView(views, "m", "lease", false)).toEqual([]);
    expect(toggleView([], "m", "lease", true)).toEqual([
      v({ field_mode: "all", fields: [], masked: [] }),
    ]);
  });
});

describe("勾字段", () => {
  it("从全部字段取消一个 = 只给其余；只给的勾满 = 回到全部字段", () => {
    const off = toggleFieldIn(
      [v({ field_mode: "all" })],
      "m",
      "lease",
      "tenant_id",
      false,
      MEMBERS,
    );
    expect(off.convertedFromExclude).toBe(false);
    expect(off.views).toEqual([
      v({ field_mode: "include", fields: ["company", "contract_no", "amount"], masked: [] }),
    ]);
    const back = toggleFieldIn(off.views, "m", "lease", "tenant_id", true, MEMBERS);
    expect(back.views).toEqual([v({ field_mode: "all", fields: [], masked: [] })]);
  });
  it("不在组里的视图勾一个字段 = 只给它；取消最后一个 = 移出", () => {
    const one = toggleFieldIn([], "m", "lease", "amount", true, MEMBERS);
    expect(one.views).toEqual([v({ field_mode: "include", fields: ["amount"], masked: [] })]);
    expect(toggleFieldIn(one.views, "m", "lease", "amount", false, MEMBERS).views).toEqual([]);
  });
  it("取消勾选的字段同时去掉不展示数值", () => {
    const views = [v({ field_mode: "all", masked: ["amount"] })];
    const got = toggleFieldIn(views, "m", "lease", "amount", false, MEMBERS).views;
    expect(got[0].masked).toEqual([]);
  });
});

describe("存量「除了这些字段」（Review Focus 1）", () => {
  const legacy = v({ field_mode: "exclude", fields: ["tenant_id"], masked: ["amount"] });
  const other = v({ view: "park", field_mode: "all" });
  it("别的视图上的操作不碰它：原样保留（同一个对象）", () => {
    const views = [legacy, other];
    let next = toggleView(views, "m", "park", false);
    next = toggleView(next, "m", "summary", true);
    next = toggleHideValue(next, "m", "summary", "x", true);
    next = toggleFieldIn(next, "m", "summary", "x", false, ["x", "y"]).views;
    expect(next[0]).toBe(legacy);
    expect(next[0]).toEqual({
      model: "m",
      view: "lease",
      field_mode: "exclude",
      fields: ["tenant_id"],
      masked: ["amount"],
    });
  });
  it("勾满（回到全部字段）或全取消（移出）不用确认", () => {
    const full = toggleFieldIn([legacy], "m", "lease", "tenant_id", true, MEMBERS);
    expect(full.convertedFromExclude).toBe(false);
    expect(full.views[0].field_mode).toBe("all");
    const one = [v({ field_mode: "exclude", fields: ["company", "contract_no", "tenant_id"] })];
    const gone = toggleFieldIn(one, "m", "lease", "amount", false, MEMBERS);
    expect(gone).toEqual({ views: [], convertedFromExclude: false });
  });
  it("改它的勾选换算成等价的只给，并告诉界面要先确认", () => {
    const got = toggleFieldIn([legacy], "m", "lease", "company", false, MEMBERS);
    expect(got.convertedFromExclude).toBe(true);
    expect(got.views).toEqual([
      v({ field_mode: "include", fields: ["contract_no"], masked: ["amount"] }),
    ]);
  });
});

describe("不展示数值", () => {
  it("只给的字段里打开 = 进 masked、出 fields（与后端规整一致）；关掉回到 fields", () => {
    const views = [v({ field_mode: "include", fields: ["company", "amount"], masked: [] })];
    const on = toggleHideValue(views, "m", "lease", "amount", true);
    expect(on[0]).toEqual(v({ field_mode: "include", fields: ["company"], masked: ["amount"] }));
    expect(viewState(on[0], MEMBERS)).toBe("partial");
    const off = toggleHideValue(on, "m", "lease", "amount", false);
    expect(off[0]).toEqual(v({ field_mode: "include", fields: ["company", "amount"], masked: [] }));
  });
  it("没勾的字段不能设", () => {
    const views = [v({ field_mode: "include", fields: ["company"] })];
    expect(toggleHideValue(views, "m", "lease", "amount", true)).toBe(views);
    const ex = [v({ field_mode: "exclude", fields: ["amount"] })];
    expect(toggleHideValue(ex, "m", "lease", "amount", true)).toBe(ex);
  });
});

describe("搜索（Review Focus 2）", () => {
  const catalog: AccessCatalogModel[] = [
    {
      model: "m",
      name: "租赁",
      views: [
        {
          view: "lease",
          title: "租赁明细",
          fields: MEMBERS,
          members: [
            { name: "company", title: "项目公司", kind: "dimension" },
            { name: "contract_no", title: "合同编号", kind: "dimension" },
            { name: "tenant_id", title: "租户证件号", kind: "dimension" },
            { name: "amount", title: "合同金额", kind: "measure" },
          ],
        },
        { view: "park", title: "园区汇总", fields: ["area"], members: [] },
      ],
    },
    { model: "n", name: "别的", views: [{ view: "x", fields: ["y"] }] },
  ];
  it("按中文名或编码，只留命中的和祖先", () => {
    expect(filterTree(catalog, "")).toBe(catalog);
    const hit = filterTree(catalog, "合同");
    expect(hit).toHaveLength(1);
    expect(hit[0].views.map((x) => x.view)).toEqual(["lease"]);
    expect(hit[0].views[0].fields).toEqual(["contract_no", "amount"]);
    expect(filterTree(catalog, "TENANT")[0].views[0].fields).toEqual(["tenant_id"]);

    expect(filterTree(catalog, "园区")[0].views[0].fields).toEqual(["area"]);

    expect(filterTree(catalog, "租赁")[0].views).toHaveLength(2);
  });
  it("模型节点按全部视图算：搜到的视图没勾、没搜到的视图部分勾 → 部分，不是没勾", () => {
    const shown = filterTree(catalog, "园区");
    expect(shown[0].views.map((x) => x.view)).toEqual(["park"]);
    const views = [v({ field_mode: "include", fields: ["amount"] })];
    expect(modelState(shown[0], views)).toBe("off");
    expect(modelState(catalog[0], views)).toBe("partial");
  });
  it("搜索时勾视图作用于整个视图：存成全部字段，不是只给搜到的", () => {
    const shown = filterTree(catalog, "合同编号")[0].views[0];
    expect(shown.fields).toEqual(["contract_no"]);
    expect(toggleView([], "m", shown.view, true)).toEqual([
      v({ field_mode: "all", fields: [], masked: [] }),
    ]);
  });
});
