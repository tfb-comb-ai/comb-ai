import { describe, expect, it } from "vitest";

import { dropTabState, keepOnlyTabs, readTabState, writeTabState } from "./tab-state";





describe("tab-state", () => {
  it("同一个页签写进去读得回来，不同页签互不串", () => {
    writeTabState("/a", "nodes", [1, 2]);
    writeTabState("/b", "nodes", [9]);
    expect(readTabState("/a", "nodes")).toEqual([1, 2]);
    expect(readTabState("/b", "nodes")).toEqual([9]);
  });

  it("关掉一个页签就丢掉它的状态，别的不动", () => {
    writeTabState("/a", "k", "x");
    writeTabState("/b", "k", "y");
    dropTabState("/a");

    expect(readTabState("/a", "k")).toBeUndefined();
    expect(readTabState("/b", "k")).toBe("y");
  });

  it("批量关闭只留下还开着的那几个", () => {
    writeTabState("/a", "k", 1);
    writeTabState("/b", "k", 2);
    writeTabState("/c", "k", 3);
    keepOnlyTabs(["/b"]);
    expect(readTabState("/a", "k")).toBeUndefined();
    expect(readTabState("/b", "k")).toBe(2);
    expect(readTabState("/c", "k")).toBeUndefined();
  });

  it("没存过的读出来是 undefined，而不是 null 或空对象", () => {


    dropTabState("/never");
    expect(readTabState("/never", "k")).toBeUndefined();
    writeTabState("/never", "k", null);
    expect(readTabState("/never", "k")).toBeNull();
  });
});
