import { describe, expect, it } from "vitest";

import {
  EMPTY_TABS,
  MAX_ASSET_TABS,
  assetKey,
  contextOf,
  parseAssetKey,
  splitView,
  tabsFromQuery,
  tabsReducer,
  tabsToQuery,
  type StudioTabs,
} from "./tabs";

const open = (state: StudioTabs, id: string, kind: "dataset" | "view" = "dataset") =>
  tabsReducer(state, { type: "open", ref: { kind, id } });

describe("工作区页签", () => {
  it("打开资产 = 新开一个页签并切过去；再点同一个只切过去、打开次数加一", () => {
    let state = open(EMPTY_TABS, "sales");
    state = open(state, "orders");
    expect(state.open.map((t) => t.key)).toEqual(["dataset:sales", "dataset:orders"]);
    expect(state.active).toBe("dataset:orders");
    state = open(state, "sales");
    expect(state.open.map((t) => t.key)).toEqual(["dataset:sales", "dataset:orders"]);
    expect(state.active).toBe("dataset:sales");
    expect(state.open[0]!.opened).toBe(2);
  });

  it(`最多 ${MAX_ASSET_TABS} 个，超出关最早打开的`, () => {
    let state = EMPTY_TABS;
    for (let i = 0; i <= MAX_ASSET_TABS; i += 1) state = open(state, `d${i}`);
    expect(state.open).toHaveLength(MAX_ASSET_TABS);
    expect(state.open[0]!.id).toBe("d1");
    expect(state.active).toBe(`dataset:d${MAX_ASSET_TABS}`);
  });

  it("关掉正在看的：先看右边，没有就左边；关别的不换当前；关掉最后一个 = 收起", () => {
    let state = open(open(open(EMPTY_TABS, "a"), "b"), "c");
    state = tabsReducer(state, { type: "activate", key: "dataset:b" });
    state = tabsReducer(state, { type: "close", key: "dataset:b" });
    expect(state.active).toBe("dataset:c");
    state = tabsReducer(state, { type: "close", key: "dataset:c" });
    expect(state.active).toBe("dataset:a");
    state = tabsReducer(state, { type: "activate", key: "templates" });
    state = tabsReducer(state, { type: "close", key: "dataset:a" });
    expect(state).toEqual({ fixed: ["templates"], open: [], active: "templates" });
    state = tabsReducer(state, { type: "close", key: "templates" });
    expect(state).toEqual(EMPTY_TABS);
  });

  it("默认什么都没开（右侧收起）；固定页签点了才出现、按固定顺序排在资产前面", () => {
    expect(EMPTY_TABS.active).toBe("");
    let state = open(EMPTY_TABS, "a");
    state = tabsReducer(state, { type: "activate", key: "templates" });
    state = tabsReducer(state, { type: "activate", key: "explore" });
    expect(state.fixed).toEqual(["explore", "templates"]);
    expect(state.active).toBe("explore");

    state = tabsReducer(state, { type: "close", key: "explore" });
    expect(state.active).toBe("templates");
    state = tabsReducer(state, { type: "close", key: "templates" });
    expect(state.active).toBe("dataset:a");
  });

  it("切到不存在的页签不动", () => {
    const state = open(EMPTY_TABS, "a");
    expect(tabsReducer(state, { type: "activate", key: "dataset:zzz" })).toBe(state);
  });

  it("地址重新载入：已经开着的保留打开次数，内容一样就原样返回", () => {
    let state = open(open(EMPTY_TABS, "a"), "a");
    const loaded = tabsFromQuery(tabsToQuery(state, null)).tabs;
    expect(tabsReducer(state, { type: "load", state: loaded })).toBe(state);
    state = tabsReducer(state, {
      type: "load",
      state: tabsFromQuery("open=dataset:a&open=dataset:b&tab=dataset:b").tabs,
    });
    expect(state.open.map((t) => [t.key, t.opened])).toEqual([
      ["dataset:a", 2],
      ["dataset:b", 1],
    ]);
    expect(state.active).toBe("dataset:b");
  });
});

describe("页签与地址", () => {
  it("往返一致；默认状态是空查询串、读回来也是收起的", () => {
    expect(tabsToQuery(EMPTY_TABS, null)).toBe("");
    expect(tabsFromQuery("").tabs).toEqual(EMPTY_TABS);
    expect(tabsFromQuery("session=s1").tabs).toEqual(EMPTY_TABS);
    const withFixed = tabsReducer(open(EMPTY_TABS, "a"), { type: "activate", key: "explore" });
    expect(tabsToQuery(withFixed, null)).toBe("open=explore&open=dataset%3Aa&tab=explore");
    expect(tabsFromQuery(tabsToQuery(withFixed, null)).tabs).toEqual(withFixed);
    const state = tabsReducer(open(open(EMPTY_TABS, "m.v", "view"), "sales"), {
      type: "activate",
      key: "view:m.v",
    });
    const query = tabsToQuery(state, "s1");
    const back = tabsFromQuery(query);
    expect(back.session).toBe("s1");
    expect(back.tabs.open.map((t) => t.key)).toEqual(["view:m.v", "dataset:sales"]);
    expect(back.tabs.active).toBe("view:m.v");
  });

  it("认不出的、重复的丢掉，最多留最后 8 个；tab 指向没开着的看最后一个开着的", () => {
    const keys = Array.from({ length: 10 }, (_, i) => `open=chart:c${i}`).join("&");
    const got = tabsFromQuery(`${keys}&open=chart:c9&open=bogus:x&open=view:novew&tab=chart:c0`);
    expect(got.tabs.open.map((t) => t.id)).toEqual(
      Array.from({ length: 8 }, (_, i) => `c${i + 2}`),
    );
    expect(got.tabs.active).toBe("chart:c9");
    expect(got.tabs.fixed).toEqual([]);

    expect(tabsFromQuery("tab=templates").tabs).toEqual({
      fixed: ["templates"],
      open: [],
      active: "templates",
    });
  });

  it("视图编号按最后一个点拆成模型和视图", () => {
    expect(parseAssetKey("view:a.b.c")).toEqual({ kind: "view", id: "a.b.c" });
    expect(splitView("a.b.c")).toEqual({ model: "a.b", view: "c" });
    expect(parseAssetKey("dataset:")).toBeNull();
  });
});

describe("别的空间的报表页签", () => {
  it("地址里带上所属空间（`@空间`），页签的 key 不变；往返一致", () => {
    const state = tabsReducer(EMPTY_TABS, {
      type: "open",
      ref: { kind: "chart", id: "c1", space: "s2" },
    });
    expect(state.open[0]!.key).toBe("chart:c1");
    const query = tabsToQuery(state, null);
    expect(query).toBe("open=chart%3Ac1%40s2&tab=chart%3Ac1");
    const back = tabsFromQuery(query).tabs;
    expect(back.open[0]).toMatchObject({ kind: "chart", id: "c1", space: "s2", key: "chart:c1" });
    expect(back.active).toBe("chart:c1");

    expect(parseAssetKey("dataset:a@b")).toEqual({ kind: "dataset", id: "a@b" });
    expect(parseAssetKey("chart:c1")).toEqual({ kind: "chart", id: "c1" });
  });
});

describe("页签交给助手的上下文", () => {
  it("用助手认识的 kind；数据集去掉投影编号的后缀；附件不登记", () => {
    expect(contextOf({ kind: "dataset", id: "sales__0a1b2c3d" }, "销售")).toEqual({
      kind: "dataset",
      id: "sales",
      label: "销售",
    });
    expect(contextOf({ kind: "view", id: "m.v" }, "持仓")).toEqual({
      kind: "view",
      id: "m.v",
      label: "持仓",
    });
    expect(contextOf({ kind: "dashboard", id: "f1" }, "经营看板")?.kind).toBe("dashboard");
    expect(contextOf({ kind: "file", id: "x" }, "a.csv")).toBeNull();
  });

  it("助手写的产物能在工作区开页签、能从地址恢复；它本来就在对话里，不另外登记成上下文", () => {
    const key = "artifact:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const { tabs } = tabsFromQuery(
      `open=${encodeURIComponent(key)}&tab=${encodeURIComponent(key)}`,
    );
    expect(tabs.active).toBe(key);
    expect(tabs.open[0]?.kind).toBe("artifact");
    expect(contextOf({ kind: "artifact", id: "a" }, "报告")).toBeNull();
  });
});

describe("仓库文件页签（repofile）", () => {
  it("编号 = 空间/路径@读法；读法只认 live、change:<编号>、40 位提交号；路径不许越界", async () => {
    const { parseAssetKey, parseRepoFile, repoFileId } = await import("./tabs");
    expect(parseRepoFile("s1/模型/a.sql@live")).toEqual({
      space: "s1",
      path: "模型/a.sql",
      read: "live",
    });
    expect(parseRepoFile("s1/a@b.md@change:c-1")).toEqual({
      space: "s1",
      path: "a@b.md",
      read: "change:c-1",
    });
    expect(parseRepoFile(`s1/a.md@${"a".repeat(40)}`)?.read).toBe("a".repeat(40));
    for (const bad of ["s1/a.md@draft", "s1/../x@live", "/a@live", "s1/@live", "s1/a//b@live"])
      expect(parseRepoFile(bad)).toBeNull();
    expect(parseAssetKey("repofile:s1/a.md@live")).toEqual({
      kind: "repofile",
      id: "s1/a.md@live",
    });
    expect(parseAssetKey("repofile:s1/a.md@nope")).toBeNull();
    expect(repoFileId({ space: "s", path: "p/q.md", read: "live" })).toBe("s/p/q.md@live");
  });
});

describe("Office 文件页签（office）", () => {
  it("按文件编号建键，和会话无关；地址里读得回来", () => {
    expect(assetKey({ kind: "office", id: "F" })).toBe("office:F");
    const state = tabsReducer(EMPTY_TABS, { type: "open", ref: { kind: "office", id: "F" } });
    const query = tabsToQuery(state, null);
    expect(new URLSearchParams(query).get("open")).toBe("office:F");
    expect(tabsFromQuery(query).tabs.open.map((tab) => tab.key)).toEqual(["office:F"]);
  });

  it("不走页签那套上下文登记：文件页签自己把整份文件带进对话", () => {
    expect(contextOf({ kind: "office", id: "F" }, "销售")).toBeNull();
  });
});
