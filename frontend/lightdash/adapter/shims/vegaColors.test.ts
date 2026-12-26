// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { resolveCssVars } from "./vegaColors";

afterEach(() => {
  document.body.innerHTML = "";
});

function root(vars: Record<string, string>): HTMLElement {
  const el = document.createElement("div");
  el.className = "lightdash-root";
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  document.body.appendChild(el);
  return el;
}

describe("resolveCssVars：Vega 的 canvas 渲染不认 var()", () => {
  it("把 var(--x, #回退) 换成根元素上的计算值，递归处理嵌套配置", () => {
    const el = root({ "--mantine-color-ldGray-7": "#c1c2c5" });
    const config = {
      axis: { labelColor: "var(--mantine-color-ldGray-7, #495057)", labelFontSize: 12 },
      list: ["var(--mantine-color-ldGray-7, #000)", "plain"],
    };
    expect(resolveCssVars(config, el)).toEqual({
      axis: { labelColor: "#c1c2c5", labelFontSize: 12 },
      list: ["#c1c2c5", "plain"],
    });
  });

  it("变量没定义就用回退色（浅色模式的值）", () => {
    const el = root({});
    expect(resolveCssVars({ a: "var(--nope, #495057)" }, el)).toEqual({ a: "#495057" });
  });

  it("既没定义也没回退：保持原样，不抛错", () => {
    const el = root({});
    expect(resolveCssVars({ a: "var(--nope)" }, el)).toEqual({ a: "var(--nope)" });
  });

  it("一个字符串里多处 var 也都换；不改入参，不动非字符串", () => {
    const el = root({ "--a": "red" });
    const input = { shadow: "0 0 var(--a, blue) var(--b, green)", n: 3, flag: true, none: null };
    const snapshot = structuredClone(input);
    expect(resolveCssVars(input, el)).toEqual({
      shadow: "0 0 red green",
      n: 3,
      flag: true,
      none: null,
    });
    expect(input).toEqual(snapshot);
  });
});
