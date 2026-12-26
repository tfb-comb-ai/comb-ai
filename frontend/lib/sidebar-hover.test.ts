import { describe, expect, it } from "vitest";

import { hoverReducer, initialHover, isHoverExpanded, type HoverEvent } from "./sidebar-hover";

const run = (...events: HoverEvent[]) => events.reduce(hoverReducer, initialHover);

describe("侧栏悬停展开", () => {
  it("指针进出：进入展开，离开收起", () => {
    expect(isHoverExpanded(run("enter"))).toBe(true);
    expect(isHoverExpanded(run("enter", "leave"))).toBe(false);
  });

  it("菜单开着时指针离开侧栏也不收起（点开空间切换的那一瞬间就会 leave）", () => {
    expect(isHoverExpanded(run("enter", "hold", "leave"))).toBe(true);
  });

  it("菜单关闭后才收起", () => {
    expect(isHoverExpanded(run("enter", "hold", "leave", "release"))).toBe(false);
  });

  it("菜单关闭会清掉卡住的「指针在内」（菜单被移除时浏览器不补发 leave）", () => {
    expect(run("enter", "hold", "release").inside).toBe(false);
    expect(isHoverExpanded(run("enter", "hold", "release", "enter"))).toBe(true);
  });

  it("两个菜单：关掉一个，另一个还开着就继续展开", () => {
    expect(isHoverExpanded(run("hold", "hold", "release"))).toBe(true);
    expect(isHoverExpanded(run("hold", "hold", "release", "release"))).toBe(false);
  });

  it("多余的 release 不会把计数减成负数，之后新开的菜单仍然生效", () => {
    expect(run("release", "release").holds).toBe(0);
    expect(isHoverExpanded(run("release", "hold"))).toBe(true);
  });
});
