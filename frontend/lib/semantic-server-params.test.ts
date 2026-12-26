// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InactiveParams, ParamForm } from "@/components/semantic-server/param-form";
import { setRuntimeLocale } from "@/i18n/runtime";
import type { Param } from "./semantic-server";



let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await setRuntimeLocale("zh-CN");
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function render(element: ReturnType<typeof createElement>) {
  root = createRoot(container);
  act(() => root!.render(element));
}

const known: Param = { group: "cube", key: "CUBEJS_CONCURRENCY", kind: "int", default: "16" };
const fresh: Param = {
  group: "cube",
  key: "CUBEJS_BRAND_NEW",
  kind: "int",
  description: { zh: "新版本的参数", en: "New in this version" },
};

describe("参数表随版本", () => {
  it("没有前端文案的新参数显示目录里的说明；核对结果标在参数上", () => {
    render(
      createElement(ParamForm, {
        catalog: [known, fresh],
        values: {},
        dirty: new Set<string>(),
        version: "1.8.0",
        check: {
          checked: true,
          missing: ["cube.CUBEJS_BRAND_NEW"],
          defaults: { "cube.CUBEJS_CONCURRENCY": { previous: "8", current: "16" } },
        },
        onChange: () => {},
      }),
    );
    const row = (name: string) => container.querySelector(`[data-param="${name}"]`)!.textContent;
    expect(row("cube.CUBEJS_CONCURRENCY")).toContain("每个模型同时执行的查询数");
    expect(row("cube.CUBEJS_CONCURRENCY")).toContain("原为 8");
    expect(row("cube.CUBEJS_BRAND_NEW")).toContain("新版本的参数");
    expect(row("cube.CUBEJS_BRAND_NEW")).toContain("源码里没有这个参数");
    expect(row("cube.CUBEJS_CONCURRENCY")).not.toContain("源码里没有这个参数");
  });

  it("不适用的值单列，点清除交给页面记下", () => {
    const onToggle = vi.fn();
    render(
      createElement(InactiveParams, {
        inactive: { cube: { CUBESQL_STREAM_MODE: "true" } },
        version: "1.8.0",
        clearing: new Set<string>(),
        onToggle,
      }),
    );
    const item = container.querySelector('[data-param="cube.CUBESQL_STREAM_MODE"]')!;
    expect(item.textContent).toContain("cube.CUBESQL_STREAM_MODE = true");
    act(() => item.querySelector("button")!.click());
    expect(onToggle).toHaveBeenCalledWith("cube.CUBESQL_STREAM_MODE");
  });

  it("没有不适用的值就不显示这一组", () => {
    render(
      createElement(InactiveParams, {
        inactive: {},
        version: "1.8.0",
        clearing: new Set<string>(),
        onToggle: () => {},
      }),
    );
    expect(container.querySelector('[data-testid="inactive-params"]')).toBeNull();
  });
});
