import { describe, expect, it } from "vitest";

import type { PageStatus } from "@/lib/data-app";

import { componentProposalKey, componentProposalOf, previewVerdict } from "./component-proposal";

const COMPONENT = {
  key: "x-gauge@1",
  name: "仪表盘",
  description: "达成",
  props: [{ name: "query", type: "string", required: true, description: "查询名" }],
  libs: ["echarts"],
  runtime: 'shuzi.components.register("x-gauge@1", function () {});',
  example: '<section data-sz="x-gauge@1"></section>',
};

const card = (
  state: PageStatus["cards"][number]["state"],
  component = "x-gauge@1",
  message = "",
) => ({
  card: "g",
  component,
  title: "达成",
  state,
  message,
  query: "q",
});
const status = (...cards: PageStatus["cards"]): PageStatus => ({ cards, queries: [] });

describe("componentProposalOf：读 propose_component 的入参", () => {
  it("读得懂对象，也读得懂写成 JSON 字符串的 component", () => {
    const proposal = componentProposalOf({ summary: "仪表盘组件", component: COMPONENT });
    expect(proposal?.component.key).toBe("x-gauge@1");
    expect(proposal?.component.css).toBe("");
    const loose = componentProposalOf({
      summary: "仪表盘组件",
      component: JSON.stringify(COMPONENT),
    });
    expect(loose).toEqual(proposal);
  });

  it("形状不对就不画卡片", () => {
    expect(componentProposalOf({ summary: "x" })).toBeNull();
    expect(
      componentProposalOf({ summary: "x", component: { ...COMPONENT, props: "x" } }),
    ).toBeNull();
    expect(componentProposalOf("not json")).toBeNull();
  });
});

describe("componentProposalKey：回执的键", () => {
  it("同一个调用编号、内容不同就是不同的提议（有的服务商每轮都从 call_1 起编）", () => {
    const a = componentProposalOf({ summary: "s", component: COMPONENT })!;
    const b = componentProposalOf({ summary: "s", component: { ...COMPONENT, name: "表盘" } })!;
    expect(componentProposalKey("call_1", a)).not.toBe(componentProposalKey("call_1", b));
    expect(componentProposalKey("call_1", a)).toBe(componentProposalKey("call_1", a));
  });
});

describe("previewVerdict：预览全部画出来才能批准", () => {
  it("还没报运行情况、在加载、没有数据、出错、页面里没有这个组件：都不能批准", () => {
    expect(previewVerdict(null, "x-gauge@1")).toMatchObject({ ready: false, reason: "waiting" });
    expect(previewVerdict(status(card("loading")), "x-gauge@1")).toMatchObject({
      ready: false,
      reason: "loading",
    });
    expect(previewVerdict(status(card("empty")), "x-gauge@1")).toMatchObject({
      ready: false,
      reason: "empty",
    });
    expect(
      previewVerdict(status(card("error", "x-gauge@1", "查询结果里没有 orders.gmv")), "x-gauge@1"),
    ).toEqual({
      ready: false,
      reason: "error",
      message: "查询结果里没有 orders.gmv",
    });
    expect(previewVerdict(status(card("ready", "kpi@1")), "x-gauge@1")).toMatchObject({
      ready: false,
      reason: "none",
    });
  });

  it("这个组件的每张图卡都 ready 才行；一张出错就不行", () => {
    expect(previewVerdict(status(card("ready")), "x-gauge@1")).toEqual({
      ready: true,
      reason: "ready",
    });
    expect(
      previewVerdict(
        status(card("ready"), { ...card("error", "x-gauge@1", "坏了"), card: "g2" }),
        "x-gauge@1",
      ),
    ).toMatchObject({ ready: false, reason: "error" });
  });
});
