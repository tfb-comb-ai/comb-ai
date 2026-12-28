// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { saveTabs, saveWorkspacePath, tabScope } from "./page-tabs";
import { readSpaceChoice, chooseSpace, rememberSpaceHere } from "./space-selection";
import { planScopeSwitch, planSpaceSwitch, spaceNeutralPath } from "./space-switch";

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe("切换空间时地址退回列表页", () => {
  it.each([
    ["/reports?file=abc&published=1", "/reports/library"],
    ["/reports?sharedFile=abc", "/reports/library"],
    ["/reports?folder=f1", "/reports/library"],
    ["/graphic-walker?file=abc", "/reports/library"],

    ["/reports/view?item=i1", "/reports/view?item=i1"],
    ["/data-factory?kind=model&folder=f1&trash=1", "/data-factory?kind=model"],
    ["/data-factory?folder=f1", "/data-factory"],
    ["/workflows/edit?id=w1", "/workflows"],
    ["/admin/datasets/edit?id=d1", "/data-factory?kind=table"],
    ["/admin/collections/edit?id=c1", "/data-factory?kind=collection"],
    ["/models/edit?id=m1", "/data-factory?kind=model"],
    ["/explore?model=m1&view=v", "/explore"],
    ["/code?change=c1", "/code"],
    ["/docs?p=explore/a", "/docs?p=explore/a"],
  ])("%s → %s", (input, expected) => {
    expect(spaceNeutralPath(input)).toBe(expected);
  });

  it("没有具体对象的页面原样保留", () => {
    for (const path of ["/", "/sql", "/ai", "/workflows", "/workflows/runs", "/settings/spaces"]) {
      expect(spaceNeutralPath(path)).toBe(path);
    }
  });
});

describe("页签整体重映射", () => {
  const tabs = [
    { path: "/", label: "工作台" },
    { path: "/reports?file=a", label: "报表 · 估值总览" },
    { path: "/reports?file=b", label: "报表 · 交易总览" },
    { path: "/sql", label: "SQL 查询" },
    { path: "/workflows/edit?id=w1", label: "工作流 · 日结" },
  ];

  it("对象页签退成列表页并去重，普通页面和首页保留", () => {
    const plan = planSpaceSwitch(tabs, "/reports?file=a", "工作台");
    expect(plan.tabs.map((t) => t.path)).toEqual(["/", "/reports/library", "/sql", "/workflows"]);
    expect(plan.target).toBe("/reports/library");
  });

  it("没有任何旧空间对象的页签不被改动（标题也保留）", () => {
    const plan = planSpaceSwitch(
      [
        { path: "/", label: "工作台" },
        { path: "/sql", label: "我的查询" },
      ],
      "/sql",
      "工作台",
    );
    expect(plan.tabs).toEqual([
      { path: "/", label: "工作台" },
      { path: "/sql", label: "我的查询" },
    ]);
    expect(plan.target).toBe("/sql");
  });
});

describe("换成目标空间自己的那一组", () => {
  const inA = [
    { path: "/", label: "工作台" },
    { path: "/reports/library?file=a", label: "甲" },
    { path: "/workflows/edit?id=w1", label: "日结" },
  ];
  const inB = [
    { path: "/", label: "工作台" },
    { path: "/sql", label: "SQL" },
    { path: "/reports/library?file=b", label: "乙" },
  ];
  const b = tabScope("t", "user:u", "b");

  it("来过的空间：页签、顺序、停在哪都和离开时一样", () => {
    saveTabs(inB, b);
    saveWorkspacePath("/reports/library?file=b", b);
    expect(planScopeSwitch(b, inA, "/reports/library?file=a", "工作台")).toEqual({
      tabs: inB,
      target: "/reports/library?file=b",
    });

    const settings = "/settings?scope=spaces&section=members";
    expect(planScopeSwitch(b, inA, settings, "工作台")).toEqual({ tabs: inB, target: settings });
  });

  it("没来过的空间：首页加当前这一页的列表页，不带旧空间别的页签", () => {
    const plan = planScopeSwitch(b, inA, "/reports/library?file=a", "工作台");
    expect(plan.tabs.map((tab) => tab.path)).toEqual(["/", "/reports/library"]);
    expect(plan.target).toBe("/reports/library");
  });
});

describe("当前空间每个浏览器标签页各记各的", () => {
  it("自己记过就用自己的；别处切了空间只影响没记过的（新开的标签页）", () => {
    localStorage.setItem("shuzi.space", "a");
    expect(readSpaceChoice()).toBe("a");
    rememberSpaceHere("a");
    localStorage.setItem("shuzi.space", "b");
    expect(readSpaceChoice()).toBe("a");
    chooseSpace("c");
    expect(readSpaceChoice()).toBe("c");
    sessionStorage.clear();
    expect(readSpaceChoice()).toBe("c");
  });
});
