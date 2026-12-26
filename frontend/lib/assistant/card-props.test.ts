import { describe, expect, it } from "vitest";

import {
  cardProps,
  changedProps,
  declaredRequest,
  declaredRequestOfCard,
  shownValue,
  type PropSpec,
} from "./card-props";

const BAR: PropSpec[] = [
  { name: "query", type: "string", required: true, label: "查询" },
  { name: "x", type: "field", required: true, label: "类目" },
  { name: "y", type: "fields", required: true, label: "度量" },
  { name: "horizontal", type: "boolean", default: false, label: "横向" },
  { name: "legend", type: "enum", enum: ["auto", "bottom"], default: "auto", label: "图例" },
];
const KNOWN = [{ id: "bar", version: 1, libs: ["echarts"], name: "柱状图", props: BAR }];
const QUERIES = {
  q: {
    source: "model",
    request: {
      model_id: "sales",
      view: "orders",
      query: {
        measures: ["orders.gmv", "orders.count"],
        dimensions: ["orders.region"],
        timeDimensions: [{ dimension: "orders.day", granularity: "month" }],
      },
    },
  },
  q2: { source: "model", request: { model_id: "sales", view: "orders", query: {} } },
};
const page = (tag: string) =>
  `<html><head><script>var decoy = '<section data-card="by_region" data-sz="bar@1" data-x="decoy">';</script>
<script type="application/json" id="sz-queries">${JSON.stringify(QUERIES)}</script></head><body>${tag}
<section data-card="free"><p>手写的</p></section></body></html>`;
const TAG =
  '<section class="sz-col-6 wide" data-sz="bar@1" data-card="by_region" data-card-title="区域 &quot;对比&quot; &amp; 排名" data-query="q" data-x="orders.region" data-y=\'orders.gmv,orders.count\'></section>';

describe("cardProps：一张组件图卡现在写着什么", () => {
  it("读出组件、标题、占几栏、各参数的原文；脚本里的字符串不算标签", () => {
    const got = cardProps(page(TAG), "by_region", KNOWN)!;
    expect(got.key).toBe("bar@1");
    expect(got.name).toBe("柱状图");
    expect(got.values).toEqual({
      "card-title": '区域 "对比" & 排名',
      col: "6",
      query: "q",
      x: "orders.region",
      y: "orders.gmv,orders.count",
      horizontal: "",
      legend: "",
    });
  });
  it("给出页面里声明的查询，和每个查询里能当字段用的成员", () => {
    const got = cardProps(page(TAG), "by_region", KNOWN)!;
    expect(got.queries).toEqual(["q", "q2"]);
    expect(got.members.q).toEqual(["orders.gmv", "orders.count", "orders.region", "orders.day"]);
    expect(got.members.q2).toEqual([]);
  });
  it("手写的图卡、页面里没有的图卡、平台没有的组件版本：都不是能在面板里改的", () => {
    expect(cardProps(page(TAG), "free", KNOWN)).toBeNull();
    expect(cardProps(page(TAG), "nope", KNOWN)).toBeNull();
    expect(cardProps(page(TAG.replace("bar@1", "bar@9")), "by_region", KNOWN)).toBeNull();
  });
  it("查询声明写坏了也读得出参数，只是没有字段可选", () => {
    const broken = page(TAG).replace(JSON.stringify(QUERIES), "{ 不是 json");
    const got = cardProps(broken, "by_region", KNOWN)!;
    expect(got.values.x).toBe("orders.region");
    expect(got.queries).toEqual([]);
  });
});

describe("changedProps：只交改过的", () => {
  const before = { "card-title": "各区域", col: "6", x: "orders.region", horizontal: "" };
  it("和原来一样的不交；首尾空白不算改动", () => {
    expect(changedProps(before, { ...before, x: " orders.region " })).toEqual({});
  });
  it("改了的交新值，清空的交 null（去掉这个参数）", () => {
    expect(
      changedProps(before, { ...before, horizontal: "true", col: "", x: "orders.day" }),
    ).toEqual({
      horizontal: "true",
      col: null,
      x: "orders.day",
    });
  });
});

describe("shownValue", () => {
  it("没写的显示默认值，写了的显示写的", () => {
    expect(shownValue(BAR[3]!, "")).toBe("false");
    expect(shownValue(BAR[3]!, "true")).toBe("true");
    expect(shownValue(BAR[1]!, "")).toBe("");
  });
});

describe("页面声明的查询（图卡还没取过数时数据来源照它显示）", () => {
  const page = `<script type="application/json" id="sz-queries" data-sz-src="n3">${JSON.stringify({
    q_latest: {
      source: "model",
      request: {
        model_id: "crowd",
        view: "daily",
        query: {
          measures: ["daily.composite_pct"],
          filters: [
            { member: "daily.market", operator: "equals", values: ["all"] },
            { member: "daily.board", operator: "equals", values: [{ $param: "board" }] },
            { or: [{ member: "daily.x", operator: "equals", values: [{ $param: "x" }] }] },
          ],
          timeDimensions: [
            { dimension: "daily.trade_date", granularity: "day", dateRange: { $param: "range" } },
          ],
        },
      },
    },
  })}</script>
  <section data-sz="kpi@1" data-card="c1" data-query="q_latest" data-sz-src="n4"></section>
  <section data-card="hand"></section>`;

  it("按图卡找到它绑的查询；引用了参数的筛选、时间范围去掉（参数还没有值）", () => {
    expect(declaredRequestOfCard(page, "c1")).toEqual({
      model_id: "crowd",
      view: "daily",
      query: {
        measures: ["daily.composite_pct"],
        filters: [{ member: "daily.market", operator: "equals", values: ["all"] }],
        timeDimensions: [{ dimension: "daily.trade_date", granularity: "day" }],
      },
    });
    expect(declaredRequest(page, "q_latest")?.model_id).toBe("crowd");
  });
  it("手写的图卡、没有这个查询、声明写坏了：null", () => {
    expect(declaredRequestOfCard(page, "hand")).toBeNull();
    expect(declaredRequest(page, "nope")).toBeNull();
    expect(declaredRequest('<script id="sz-queries">{坏的</script>', "q")).toBeNull();
  });
});
