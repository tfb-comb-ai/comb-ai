import { describe, expect, it } from "vitest";

import type { NativeQueryRequest } from "@/lib/contracts.gen";

import {
  categoryOf,
  filterItems,
  NO_FILTER,
  NO_PREFS,
  parsePrefs,
  rank,
  step,
  toggleFavorite,
  togglePin,
  type LibraryItem,
} from "./library";
import { demoPage, examplePage, templatePage, withStyle } from "./pages";
import { dimensionValues, measureKind, sampleAnswer, timeValues, titleOf } from "./sample-data";

const ask = (query: Record<string, unknown>) =>
  sampleAnswer({ model_id: "m", view: "v", query } as unknown as NativeQueryRequest);
const rowsOf = (query: Record<string, unknown>) =>
  ask(query).data as unknown as Record<string, string>[];

describe("样例数据", () => {
  it("同一个请求永远同一份", () => {
    const q = { measures: ["v.gmv"], dimensions: ["v.channel"] };
    expect(rowsOf(q)).toEqual(rowsOf(q));
  });

  it("维度按名字给像样的取值，度量按名字给量级", () => {
    expect(dimensionValues("v.channel")).toContain("官网");
    expect(dimensionValues("funnel.top_loss_step")).toContain("完成注册");
    expect(dimensionValues("geo.province")).toContain("广东");
    expect(measureKind("v.refund_rate")).toBe("ratio");
    expect(measureKind("v.gmv_yoy")).toBe("change");
    expect(measureKind("v.users")).toBe("count");
    expect(measureKind("v.total_score")).toBe("score");
    expect(measureKind("v.gmv")).toBe("amount");
    const [row] = rowsOf({ measures: ["v.gmv", "v.rate", "v.orders"] });
    expect(Number(row["v.rate"])).toBeGreaterThan(0);
    expect(Number(row["v.rate"])).toBeLessThan(1);
    expect(row["v.orders"]).toMatch(/^\d+$/);
    expect(row["v.gmv"]).toMatch(/^\d+\.\d{2}$/);
  });

  it("时间维度按粒度给升序的时间点，带粒度的键和不带的都有", () => {
    const rows = rowsOf({
      measures: ["v.gmv"],
      timeDimensions: [{ dimension: "v.day", granularity: "month" }],
    });
    expect(rows).toHaveLength(6);
    expect(rows[0]["v.day.month"]).toBe("2026-06-01T00:00:00.000");
    expect(rows[0]["v.day"]).toBe(rows[0]["v.day.month"]);
    expect(timeValues("day")).toHaveLength(30);

    expect(
      Object.keys(rowsOf({ measures: ["v.gmv"], timeDimensions: [{ dimension: "v.day" }] })[0]),
    ).toEqual(["v.gmv"]);
  });

  it("漏斗步骤越往后越少；按度量降序、取前几行照请求办", () => {
    const funnel = rowsOf({ measures: ["f.users"], dimensions: ["f.channel", "f.step"] });
    const app = funnel.filter((r) => r["f.channel"] === "官网").map((r) => Number(r["f.users"]));
    expect(app).toEqual([...app].sort((a, b) => b - a));
    const top = rowsOf({
      measures: ["v.gmv"],
      dimensions: ["v.region"],
      order: { "v.gmv": "desc" },
      limit: 2,
    });
    expect(top).toHaveLength(2);
    expect(Number(top[0]["v.gmv"])).toBeGreaterThanOrEqual(Number(top[1]["v.gmv"]));
  });

  it("比率标成百分比，给成员起显示名", () => {
    const annotation = ask({ measures: ["v.gmv", "v.conversion"], dimensions: ["v.channel"] })
      .annotation as Record<string, Record<string, { shortTitle: string; format?: string }>>;
    expect(annotation.measures["v.conversion"].format).toBe("percent");
    expect(annotation.measures["v.gmv"].format).toBeUndefined();
    expect(annotation.measures["v.gmv"].shortTitle).toBe("销售额");
    expect(annotation.dimensions["v.channel"].shortTitle).toBe("渠道");
  });

  it("上期值、增量、占比各有叫法，明细表三列不同名", () => {
    expect(
      ["v.gmv", "v.gmv_prev", "v.gmv_delta", "v.gmv_share", "v.last_gmv"].map(titleOf),
    ).toEqual(["销售额", "上期销售额", "销售额增量", "销售额占比", "上期销售额"]);
    expect(titleOf("v.top_share")).toBe("top_share");
  });

  it("实际、预算、目标不同名，达成率是比率（演示页「各月收入：实际、预算与达成率」）", () => {
    expect(
      ["f.revenue_total", "f.budget_revenue", "o.gmv_target", "f.budget_achievement"].map(titleOf),
    ).toEqual(["销售额", "预算销售额", "目标销售额", "预算达成率"]);
    expect(measureKind("f.budget_achievement")).toBe("ratio");
    const rate = Number(rowsOf({ measures: ["f.budget_achievement"] })[0]["f.budget_achievement"]);
    expect(rate).toBeGreaterThan(0.8);
    expect(rate).toBeLessThan(1.2);
  });

  it("起点 → 终点：没有自己到自己的线路，往返成对", () => {
    const flows = rowsOf({ measures: ["g.orders"], dimensions: ["g.ship_from", "g.ship_to"] });
    expect(flows.length).toBeGreaterThan(0);
    expect(flows.every((r) => r["g.ship_from"] !== r["g.ship_to"])).toBe(true);
    const has = (a: string, b: string) =>
      flows.some((r) => r["g.ship_from"] === a && r["g.ship_to"] === b);
    expect(has("广东", "浙江") && has("浙江", "广东")).toBe(true);
  });

  it("结论卡里的最大 / 最小那一项和图上对得上", () => {
    const bridge = rowsOf({ measures: ["g.gmv_delta"], dimensions: ["g.channel"] });
    const sorted = [...bridge].sort((a, b) => Number(b["g.gmv_delta"]) - Number(a["g.gmv_delta"]));
    const [found] = rowsOf({
      measures: ["g.top_delta"],
      dimensions: ["g.top_channel", "g.bottom_channel"],
    });
    expect(found["g.top_channel"]).toBe(sorted[0]["g.channel"]);
    expect(found["g.bottom_channel"]).toBe(sorted.at(-1)?.["g.channel"]);
    expect(found["g.top_delta"]).toBe(sorted[0]["g.gmv_delta"]);
    const loss = rowsOf({ measures: ["f.lost"], dimensions: ["f.transition", "f.loss_reason"] });
    const [total] = rowsOf({
      measures: ["f.total_lost", "f.top_loss"],
      dimensions: ["f.top_transition"],
    });
    expect(Number(total["f.total_lost"])).toBe(
      loss.reduce((sum, r) => sum + Number(r["f.lost"]), 0),
    );
  });

  it("原因这类说明维度跟着前一个维度走，一个环节一行", () => {
    const loss = rowsOf({
      measures: ["f.lost", "f.drop_rate"],
      dimensions: ["f.transition", "f.loss_reason"],
    });
    const steps = loss.map((r) => r["f.transition"]);
    expect(new Set(steps).size).toBe(steps.length);
    expect(loss.every((r) => r["f.loss_reason"])).toBe(true);
    expect(loss.every((r) => Number(r["f.drop_rate"]) > 0 && Number(r["f.drop_rate"]) < 1)).toBe(
      true,
    );
  });
});

describe("预览页面", () => {
  it("只换根元素的风格", () => {
    expect(withStyle('<html data-style="STYLE_ID"><b data-style="x"></b></html>', "plain")).toBe(
      '<html data-style="plain"><b data-style="x"></b></html>',
    );
    expect(withStyle('<html lang="zh"><body></body></html>', "light")).toBe(
      '<html lang="zh" data-style="light"><body></body></html>',
    );
    expect(templatePage('<html data-style="STYLE_ID"></html>', "dark-board")).toContain(
      'data-style="dark-board"',
    );
  });

  it("演示页用组件、查询声明是合法 JSON", () => {
    const page = demoPage("light");
    expect(page).toContain('<html lang="zh-CN" data-style="light">');
    const json = /id="sz-queries">([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "";
    expect(Object.keys(JSON.parse(json))).toContain("q_total");
    for (const query of page.matchAll(/data-query="([^"]+)"/g))
      expect(json).toContain(`"${query[1]}"`);
  });

  it("组件例子：查询挪进 head，筛选放筛选条", () => {
    const example =
      '<script type="application/json" id="sz-queries">{"q":{}}</script>\n<section class="sz-col-4" data-sz="kpi@1" data-card="a"></section>';
    const page = examplePage(example, "light");
    expect(page.indexOf("sz-queries")).toBeLessThan(page.indexOf("<body>"));
    expect(page).toContain('<div class="sz-grid"><section data-sz="kpi@1"');
    expect(
      examplePage('<section data-sz="date-range@1" data-card="d"></section>', "light"),
    ).toContain('<div class="sz-filters">');
  });

  it("筛选类组件的例子：只有筛选进筛选条，跟着筛的图表进栅格（不再挤在筛选条最右边）", () => {
    const example = [
      '<section data-sz="date-range@1" data-card="d" data-param="p"></section>',
      "<!-- 说明 -->",
      '<section class="sz-col-12" data-sz="trend@1" data-card="t" data-query="q"></section>',
    ].join("\n");
    const page = examplePage(example, "light");
    const box = (cls: string) =>
      new RegExp(`<div class="${cls}">([\\s\\S]*?)</div>`).exec(page)?.[1] ?? "";
    const tags = (html: string) => [...html.matchAll(/data-sz="([^"]+)"/g)].map((m) => m[1]);
    expect(tags(box("sz-filters"))).toEqual(["date-range@1"]);
    expect(tags(box("sz-grid"))).toEqual(["trend@1"]);

    expect(page.indexOf('class="sz-filters"')).toBeLessThan(page.indexOf('class="sz-grid"'));
  });
});

const item = (id: string, over: Partial<LibraryItem> = {}): LibraryItem => ({
  kind: "style",
  id,
  name: id,
  description: "",
  source: "official",
  tags: [],
  ...over,
});

describe("模板库的筛选、收藏、置顶", () => {
  const items = [
    item("light", { tags: ["极简", "商务"] }),
    item("dark-board", { tags: ["科技"], dark: true }),
    item("plain", { tags: ["创意"], name: "铅笔稿" }),
    item("mine-1", { source: "mine", kind: "analysis" }),
  ];

  it("来源、标签、深浅、关键词各管一样，可以叠加", () => {
    expect(filterItems(items, NO_FILTER)).toHaveLength(4);
    expect(filterItems(items, { ...NO_FILTER, source: "mine" }).map((i) => i.id)).toEqual([
      "mine-1",
    ]);
    expect(filterItems(items, { ...NO_FILTER, tag: "科技" }).map((i) => i.id)).toEqual([
      "dark-board",
    ]);
    expect(filterItems(items, { ...NO_FILTER, tone: "dark" }).map((i) => i.id)).toEqual([
      "dark-board",
    ]);
    expect(filterItems(items, { ...NO_FILTER, tone: "light", tag: "科技" })).toEqual([]);
    expect(filterItems(items, { ...NO_FILTER, query: "铅笔" }).map((i) => i.id)).toEqual(["plain"]);
  });

  it("置顶在最前（最近置顶的更前），收藏其次，其余照原顺序", () => {
    let prefs = toggleFavorite(NO_PREFS, "plain");
    expect(rank(items, prefs).map((i) => i.id)).toEqual(["plain", "light", "dark-board", "mine-1"]);
    prefs = togglePin(prefs, "dark-board");
    prefs = togglePin(prefs, "mine-1");
    expect(rank(items, prefs).map((i) => i.id)).toEqual(["mine-1", "dark-board", "plain", "light"]);
    prefs = togglePin(toggleFavorite(prefs, "plain"), "mine-1");
    expect(prefs).toEqual({ favorites: [], pinned: ["dark-board"] });
    expect(rank(items, { favorites: ["gone"], pinned: ["gone"] }).map((i) => i.id)).toEqual([
      "light",
      "dark-board",
      "plain",
      "mine-1",
    ]);
  });

  it("存储里读回的偏好：坏的当没有，去重、只收编号", () => {
    expect(parsePrefs(null)).toEqual(NO_PREFS);
    expect(parsePrefs("{bad")).toEqual(NO_PREFS);
    expect(parsePrefs('{"favorites":["a","a",3,"<x>"],"pinned":"b"}')).toEqual({
      favorites: ["a"],
      pinned: [],
    });
  });

  it("左右切换绕回去；组件归类", () => {
    expect(step(0, -1, 43)).toBe(42);
    expect(step(42, 1, 43)).toBe(0);
    expect(step(5, 1, 0)).toBe(0);
    expect(categoryOf("cohort")).toBe("流向与时序");
    expect(categoryOf("x-gauge")).toBe("其他");
  });
});
