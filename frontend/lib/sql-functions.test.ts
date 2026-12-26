// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FunctionReference } from "@/components/sql/functions";

vi.mock("@/i18n/provider", () => ({ useLocale: () => ({ locale: "zh-CN" }) }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const fnButton = (name: string) =>
  [...host.querySelectorAll("li button")].find(
    (button) => button.textContent === name,
  ) as HTMLButtonElement;
const detail = () => host.querySelector('[data-testid="sql-function-detail"]');
const insertButton = () =>
  [...(detail()?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "插入",
  ) as HTMLButtonElement;

const expand = () =>
  act(() => (host.querySelector('[aria-expanded="false"]') as HTMLButtonElement).click());
const dblclick = (element: Element) =>
  element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

describe("当前引擎函数参考", () => {
  it("默认收起，只露出当前引擎名", () => {
    act(() =>
      root.render(createElement(FunctionReference, { dialect: "spark", onInsert: vi.fn() })),
    );
    expect(host.querySelector('[aria-expanded="false"]')).not.toBeNull();
    expect(host.querySelector("input")).toBeNull();
    expect(host.textContent).toContain("Spark SQL");
  });
  it("Spark 也有 concat_ws 的说明（原来只有 Impala / Doris 有整套资料）", () => {
    act(() =>
      root.render(createElement(FunctionReference, { dialect: "spark", onInsert: vi.fn() })),
    );
    expand();
    act(() => fnButton("concat_ws").click());
    expect(detail()?.textContent).toContain("concat_ws(separator");
    expect(detail()?.textContent).toContain("SELECT concat_ws(");
  });
  it("单击（含键盘回车）在栏底展开本引擎语法、用法与 SQL 示例，不插入", () => {
    const insert = vi.fn();
    act(() =>
      root.render(createElement(FunctionReference, { dialect: "impala", onInsert: insert })),
    );
    expand();
    expect(detail()).toBeNull();
    act(() => fnButton("group_concat").click());
    expect(detail()?.textContent).toContain("group_concat(");
    expect(detail()?.textContent).toContain("SELECT");
    expect(detail()?.textContent).toContain("分隔符");
    expect(fnButton("group_concat").getAttribute("aria-pressed")).toBe("true");
    expect(insert).not.toHaveBeenCalled();
  });
  it("双击或点说明里的「插入」插入可调用的名字和左括号", () => {
    const insert = vi.fn();
    act(() =>
      root.render(createElement(FunctionReference, { dialect: "impala", onInsert: insert })),
    );
    expand();
    act(() => fnButton("group_concat").click());
    act(() => dblclick(fnButton("group_concat")));
    expect(insert).toHaveBeenLastCalledWith("group_concat(");
    act(() => insertButton().click());
    expect(insert).toHaveBeenCalledTimes(2);
  });
  it("只读时仍能查看参考，不插入 SQL", () => {
    const insert = vi.fn();
    act(() =>
      root.render(
        createElement(FunctionReference, { dialect: "doris", onInsert: insert, readOnly: true }),
      ),
    );
    expand();
    act(() => fnButton("bitmap_union").click());
    expect(detail()?.textContent).toContain("to_bitmap");
    act(() => dblclick(fnButton("bitmap_union")));
    expect(insertButton().disabled).toBe(true);
    expect(insert).not.toHaveBeenCalled();
  });
  it("Impala 搜索与补全共用函数集合", () => {
    act(() =>
      root.render(createElement(FunctionReference, { dialect: "impala", onInsert: vi.fn() })),
    );
    expand();
    expect(host.textContent).toContain("Impala");
    expect(fnButton("collect_list")).toBeUndefined();
    const input = host.querySelector("input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "group",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(fnButton("group_concat")).toBeDefined();
    expect(fnButton("regexp_extract")).toBeUndefined();
  });
  it("切换 Doris 后替换函数、清掉上一个引擎的说明，折叠仍显示当前引擎", () => {
    const insert = vi.fn();
    act(() =>
      root.render(createElement(FunctionReference, { dialect: "impala", onInsert: insert })),
    );
    expand();
    act(() => fnButton("appx_median").click());
    expect(detail()).not.toBeNull();
    act(() =>
      root.render(createElement(FunctionReference, { dialect: "doris", onInsert: insert })),
    );
    expect(host.textContent).toContain("Doris");
    expect(fnButton("bitmap_union")).toBeDefined();
    expect(fnButton("appx_median")).toBeUndefined();
    expect(detail()).toBeNull();
    const toggle = host.querySelector('[aria-expanded="true"]') as HTMLButtonElement;
    act(() => toggle.click());
    expect(host.querySelector("input")).toBeNull();
    expect(host.textContent).toContain("Doris");
  });
});
