import { describe, expect, it } from "vitest";

import {
  expandSlash,
  filterMenu,
  parseCommandArgs,
  slashQuery,
  slashView,
  substituteArgs,
} from "./template";

const menu = [
  {
    name: "weekly",
    description: "",
    kind: "template" as const,
    scope: "tenant" as const,
    body: "按 $1 出 ${2:-本周} 的周报：$@",
  },
  {
    name: "glossary",
    description: "",
    kind: "skill" as const,
    scope: "tenant" as const,
    body: null,
  },
];

describe("参数", () => {
  it("按空白切开，引号里的空格保留，空引号也算一个参数", () => {
    expect(parseCommandArgs(`华东 "上海 杭州" ''`)).toEqual(["华东", "上海 杭州", ""]);
  });
  it("$1、$@、${1:-默认}：缺参数和空串都用默认值", () => {
    expect(substituteArgs("A=$1 B=${2:-默认} 全部=$@", ["x"])).toBe("A=x B=默认 全部=x");
    expect(substituteArgs("B=${2:-默认}", ["x", ""])).toBe("B=默认");
    expect(substituteArgs("没有=$3", ["x"])).toBe("没有=");
  });
});

describe("/ 菜单", () => {
  it("草稿以 / 开头、还没有空格时才给筛选词", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/wee")).toBe("wee");
    expect(slashQuery("/weekly 华东")).toBeNull();
    expect(slashQuery("问 /weekly")).toBeNull();
  });
  it("模板展开成正文；技能和不存在的名字不展开", () => {
    expect(expandSlash(`/weekly 华东 "第 3 周"`, menu)?.text).toBe(
      "按 华东 出 第 3 周 的周报：华东 第 3 周",
    );
    expect(expandSlash("/weekly", menu)?.text).toBe("按  出 本周 的周报：");
    expect(expandSlash("/glossary 问", menu)).toBeNull();
    expect(expandSlash("/nope x", menu)).toBeNull();
    expect(expandSlash("普通的话", menu)).toBeNull();
  });
});

describe("筛选", () => {
  it("名字开头匹配的排前面，其次名字或描述里含有", () => {
    const items = [
      {
        name: "a-weekly",
        description: "",
        kind: "template" as const,
        scope: "user" as const,
        body: "x",
      },
      {
        name: "weekly",
        description: "",
        kind: "template" as const,
        scope: "tenant" as const,
        body: "x",
      },
      {
        name: "report",
        description: "生成 weekly 报告",
        kind: "skill" as const,
        scope: "tenant" as const,
        body: null,
      },
      {
        name: "other",
        description: "",
        kind: "skill" as const,
        scope: "tenant" as const,
        body: null,
      },
    ];
    expect(filterMenu(items, "week").map((i) => i.name)).toEqual(["weekly", "a-weekly", "report"]);
    expect(filterMenu(items, "")).toHaveLength(4);
  });
});

describe("菜单开着时显示什么", () => {
  it("一个技能 / 模板都没有：照样打开，说明为什么是空的（不能打了 / 没反应）", () => {
    expect(slashView("/", [], null)).toEqual({ items: [], empty: "none" });
  });
  it("有，但筛不到：说没有匹配的", () => {
    expect(slashView("/zzz", menu, null)).toEqual({ items: [], empty: "no-match" });
    expect(slashView("/wee", menu, null)?.items.map((i) => i.name)).toEqual(["weekly"]);
  });
  it("不是 / 开头、Esc 关掉了、菜单还没读到：不显示", () => {
    expect(slashView("问", menu, null)).toBeNull();
    expect(slashView("/", menu, "/")).toBeNull();
    expect(slashView("/", undefined, null)).toBeNull();
  });
});
