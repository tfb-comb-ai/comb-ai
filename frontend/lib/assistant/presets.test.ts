import { describe, expect, it } from "vitest";

import { commandOf, presetEntries, withPresets } from "./presets";
import { expandSlash } from "./template";

const mine = (name: string, kind: "skill" | "template" = "template") => ({
  name,
  description: "我的",
  kind,
  scope: "user" as const,
  body: kind === "template" ? `我的 ${name}` : null,
});

describe("内置的 / 菜单项", () => {
  it("一个技能 / 模板都没配也有内置命令和模板；命令在前", () => {
    const entries = withPresets([]);
    const names = entries.map((e) => e.name);
    for (const name of ["new", "compact", "export", "copy", "name", "fork", "model", "thinking"])
      expect(names).toContain(name);
    for (const name of ["trend", "compare", "top", "report", "explain", "definition"])
      expect(names).toContain(name);
    expect(entries[0]!.kind).toBe("command");
    expect(entries.every((e) => e.description.length > 0)).toBe(true);
  });
  it("租户 / 个人的同名模板盖过内置模板；命令不会被盖掉", () => {
    const entries = withPresets([mine("trend"), mine("new")]);
    expect(entries.filter((e) => e.name === "trend")).toEqual([mine("trend")]);
    expect(entries.filter((e) => e.name === "new").map((e) => e.kind)).toEqual(["command"]);
  });
  it("菜单还没读到（或读失败）时只有内置的", () => {
    expect(withPresets(undefined).length).toBe(presetEntries().length);
  });
  it("内置模板缺参数时用默认值，不留空的「」", () => {
    const text = expandSlash("/trend", withPresets([]))!.text;
    expect(text).not.toContain("「」");
    expect(expandSlash('/compare 销售额 "9 月" "8 月"', withPresets([]))!.text).toContain("9 月");
  });
});

describe("命令", () => {
  const entries = withPresets([mine("weekly")]);
  it("认出命令和参数；模板、技能、普通的话都不是命令", () => {
    expect(commandOf("/compact 保留华东的口径", entries)).toEqual({
      name: "compact",
      args: "保留华东的口径",
    });
    expect(commandOf("/new", entries)).toEqual({ name: "new", args: "" });
    expect(commandOf("/weekly 华东", entries)).toBeNull();
    expect(commandOf("/nope", entries)).toBeNull();
    expect(commandOf("问 /new", entries)).toBeNull();
  });
});

describe("风格标签（风格包第二版 §2）", () => {
  const styles = [
    { id: "light", name: "浅色简洁", description: "白底" },
    { id: "ink-copper", name: "墨与铜", description: "暖调纸色" },
  ];
  it("页面风格排在菜单最后，名字是风格的中文名、带上编号；打中文能筛到", () => {
    const entries = withPresets([mine("trend")], styles);
    const last = entries.slice(-2);
    expect(last.map((e) => [e.kind, e.name, e.ref])).toEqual([
      ["style", "浅色简洁", "light"],
      ["style", "墨与铜", "ink-copper"],
    ]);
    expect(last[1]!.description).toContain("暖调纸色");
  });
  it("和技能 / 模板 / 命令重名的风格让位（名字按先来的）", () => {
    const entries = withPresets([mine("墨与铜")], styles);
    expect(entries.filter((e) => e.name === "墨与铜").map((e) => e.kind)).toEqual(["template"]);
  });
  it("没给风格（套件清单还没读到）就没有风格项", () => {
    expect(withPresets([]).some((e) => e.kind === "style")).toBe(false);
  });
});

describe("分析模板标签（设计 §6）", () => {
  it("分析模板跟在页面风格后面，名字是中文名、带上编号", () => {
    const entries = withPresets(
      [],
      [],
      [{ id: "my-analysis", name: "示例分析", description: "先看哪条支线拖垮了大盘" }],
    );
    const last = entries.at(-1)!;
    expect([last.kind, last.name, last.ref]).toEqual(["analysis", "示例分析", "my-analysis"]);
  });
});
