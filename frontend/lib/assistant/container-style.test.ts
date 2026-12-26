import { describe, expect, it } from "vitest";

import {
  BOX_FIELDS,
  boxChange,
  clampBox,
  computedBox,
  cssColor,
  readBox,
  tailwindMode,
} from "./container-style";

const TW_PAGE =
  '<html><head><script src="/page-libs/tailwind@4.3.3/index.global.js"></script></head>';

describe("容器样式：认 Tailwind，页面源码保持一种写法", () => {
  it("页面加载了 Tailwind、元素本来就用 Tailwind 类写的，才改类名", () => {
    expect(tailwindMode(TW_PAGE, "p-4 rounded-lg bg-white")).toBe(true);
    expect(tailwindMode(TW_PAGE, "sz-card note")).toBe(false);
    expect(tailwindMode("<html>", "p-4 rounded-lg")).toBe(false);
  });

  it("间距：按 Tailwind 的刻度写（4px 一格，半格也有），对不上刻度的写任意值；同一组旧的类去掉", () => {
    expect(boxChange({ class: "px-2 py-1 text-sm" }, "padding", "16", true)).toEqual({
      attrs: { class: "text-sm p-4" },
    });
    expect(boxChange({ class: "p-4" }, "padding", "6", true).attrs!.class).toBe("p-1.5");
    expect(boxChange({ class: "p-4" }, "padding", "13", true).attrs!.class).toBe("p-[13px]");
    expect(boxChange({ class: "mt-2 -mx-1 max-w-md" }, "margin", "0", true).attrs!.class).toBe(
      "max-w-md m-0",
    );

    expect(boxChange({ class: "p-2 md:p-6" }, "padding", "8", true).attrs!.class).toBe(
      "md:p-6 p-2",
    );
  });

  it("颜色、圆角、阴影、不透明度、边框都写成类名；清空 = 去掉那一组", () => {
    expect(
      boxChange({ class: "bg-white bg-cover" }, "background", "#1f2937", true).attrs!.class,
    ).toBe("bg-cover bg-[#1f2937]");
    expect(
      boxChange({ class: "bg-blue-500/50" }, "background", "var(--sz-accent)", true).attrs!.class,
    ).toBe("bg-[var(--sz-accent)]");
    expect(boxChange({ class: "rounded-md" }, "radius", "12", true).attrs!.class).toBe(
      "rounded-xl",
    );
    expect(boxChange({ class: "rounded" }, "radius", "10", true).attrs!.class).toBe(
      "rounded-[10px]",
    );
    expect(boxChange({ class: "shadow-sm" }, "shadow", "lg", true).attrs!.class).toBe("shadow-lg");
    expect(boxChange({ class: "opacity-50" }, "opacity", "0.85", true).attrs!.class).toBe(
      "opacity-85",
    );
    expect(
      boxChange({ class: "border border-gray-200" }, "border-width", "2", true).attrs!.class,
    ).toBe("border-gray-200 border-2");
    expect(boxChange({ class: "p-4 bg-white" }, "background", "", true).attrs!.class).toBe("p-4");
  });

  it("没有 Tailwind 类的写内联样式", () => {
    expect(boxChange({ class: "note" }, "padding", "16", false)).toEqual({
      style: { padding: "16px" },
    });
    expect(boxChange({}, "opacity", "0.5", false)).toEqual({ style: { opacity: "0.5" } });
    expect(boxChange({}, "border-width", "2", false)).toEqual({
      style: { "border-width": "2px", "border-style": "solid" },
    });
    expect(boxChange({}, "border-width", "", false)).toEqual({
      style: { "border-width": null, "border-style": null },
    });
    expect(boxChange({}, "shadow", "md", false).style!["box-shadow"]).toMatch(/px/);
    expect(boxChange({}, "background", "", false)).toEqual({ style: { "background-color": null } });
  });

  it("占几栏改的是我们栅格的 sz-col-N，和是不是 Tailwind 无关", () => {
    expect(boxChange({ class: "sz-col-6 p-4" }, "col", "8", true).attrs!.class).toBe(
      "p-4 sz-col-8",
    );
    expect(boxChange({ class: "sz-col-6" }, "col", "", false).attrs!.class).toBe("");
  });

  it("面板里显示现在的值：内联样式优先，其次认得的 Tailwind 类", () => {
    expect(readBox({ class: "p-4 rounded-xl bg-[#ffffff] opacity-80 sz-col-4" })).toMatchObject({
      padding: "16",
      radius: "12",
      background: "#ffffff",
      opacity: "0.8",
      col: "4",
    });
    expect(
      readBox({ class: "p-4", style: "padding: 10px; background-color: var(--sz-accent)" }),
    ).toMatchObject({ padding: "10", background: "var(--sz-accent)" });
  });
});

describe("容器样式的边界（总方案 §2）：面板里夹到边界并提示，越界不写进页面", () => {
  it("每个数值字段都有范围", () => {
    const bounds = Object.fromEntries(
      BOX_FIELDS.filter((field) => field.type === "number").map((f) => [f.name, [f.min, f.max]]),
    );
    expect(bounds).toMatchObject({
      padding: [0, 96],
      margin: [0, 96],
      radius: [0, 48],
      opacity: [0, 1],
      "width-px": [120, 2400],
      col: [1, 12],
    });
  });
  it("越界夹到边界，按步长取整，颜色只收 #RRGGBB 或风格变量", () => {
    expect(clampBox("padding", "500")).toEqual({ value: "96", clamped: true });
    expect(clampBox("opacity", "0.33")).toEqual({ value: "0.35", clamped: true });
    expect(clampBox("radius", "-3")).toEqual({ value: "0", clamped: true });
    expect(clampBox("radius", "8")).toEqual({ value: "8", clamped: false });
    expect(clampBox("background", "red")).toEqual({ value: null, clamped: true });
    expect(clampBox("background", "var(--sz-accent)")).toEqual({
      value: "var(--sz-accent)",
      clamped: false,
    });
  });
});

describe("文字样式与高度", () => {
  const TW = '<script src="/page-libs/tailwind@4/x.js"></script>';
  it("Tailwind 写的元素改类名：字号、字重、颜色、行高、对齐各是一组，互不吃掉", () => {
    const attrs = { class: "text-sm font-medium text-slate-500 text-center leading-snug h-10" };
    expect(tailwindMode(TW, attrs.class)).toBe(true);
    expect(boxChange(attrs, "font-size", "18", true).attrs?.class).toBe(
      "font-medium text-slate-500 text-center leading-snug h-10 text-[18px]",
    );
    expect(boxChange(attrs, "color", "#112233", true).attrs?.class).toBe(
      "text-sm font-medium text-center leading-snug h-10 text-[#112233]",
    );
    expect(boxChange(attrs, "text-align", "right", true).attrs?.class).toBe(
      "text-sm font-medium text-slate-500 leading-snug h-10 text-right",
    );
    expect(boxChange(attrs, "font-weight", "700", true).attrs?.class).toBe(
      "text-sm text-slate-500 text-center leading-snug h-10 font-bold",
    );
    expect(boxChange(attrs, "line-height", "1.5", true).attrs?.class).toBe(
      "text-sm font-medium text-slate-500 text-center h-10 leading-normal",
    );
    expect(boxChange(attrs, "height-px", "320", true).attrs?.class).toBe(
      "text-sm font-medium text-slate-500 text-center leading-snug h-[320px]",
    );
    expect(readBox(attrs)).toMatchObject({
      "font-size": "14",
      "font-weight": "500",
      color: "slate-500",
      "text-align": "center",
      "line-height": "1.375",
    });
  });
  it("没有 Tailwind 的写内联样式；边界夹好", () => {
    expect(boxChange({}, "font-size", "20", false).style).toEqual({ "font-size": "20px" });
    expect(boxChange({}, "line-height", "1.6", false).style).toEqual({ "line-height": "1.6" });
    expect(boxChange({}, "height-px", "", false).style).toEqual({ height: null });
    expect(readBox({ style: "font-size: 13px; text-align: right; height: 200px" })).toMatchObject({
      "font-size": "13",
      "text-align": "right",
      "height-px": "200",
    });
    expect(clampBox("font-size", "200")).toEqual({ value: "96", clamped: true });
    expect(clampBox("line-height", "0.5")).toEqual({ value: "1", clamped: true });
  });
});

describe("元素现在实际的样子（框里算出来的）→ 面板上的值", () => {
  it("颜色换成 #RRGGBB，全透明是 transparent，带透明度 / 认不出的原样", () => {
    expect(cssColor("rgb(245, 240, 230)")).toBe("#f5f0e6");
    expect(cssColor("rgba(0, 0, 0, 0)")).toBe("transparent");
    expect(cssColor("rgba(16, 24, 40, 0.5)")).toBe("rgba(16, 24, 40, 0.5)");
    expect(cssColor("oklch(0.97 0.01 80)")).toBe("oklch(0.97 0.01 80)");
  });
  it("标题 h1：字号、字重、颜色、行高（倍数）、对齐、宽高、边距、背景、边框、阴影都有值", () => {
    expect(
      computedBox({
        display: "block",
        position: "static",
        width: "340.4px",
        height: "57.6px",
        padding: "0px",
        margin: "0px 0px 8px",
        "background-color": "rgba(0, 0, 0, 0)",
        "border-radius": "0px",
        "border-top-width": "0px",
        "border-top-style": "none",
        "border-top-color": "rgb(245, 240, 230)",
        "box-shadow": "none",
        opacity: "1",
        "font-size": "48px",
        "font-weight": "700",
        color: "rgb(245, 240, 230)",
        "line-height": "57.6px",
        "text-align": "start",
      }),
    ).toEqual({
      display: "block",
      position: "static",
      "width-px": "340",
      "height-px": "58",
      padding: "0",
      margin: "0 / 0 / 8",
      background: "transparent",
      radius: "0",
      "border-width": "0",
      shadow: "none",
      opacity: "1",
      "font-size": "48",
      "font-weight": "700",
      color: "#f5f0e6",
      "line-height": "1.2",
      "text-align": "left",
    });
  });
  it("有边框的卡片：边框宽、边框色；阴影按模糊半径对回几档；行高 normal 记成 1.2", () => {
    const box = computedBox({
      "border-top-width": "1px",
      "border-top-style": "solid",
      "border-top-color": "rgb(37, 99, 235)",
      "box-shadow": "rgba(16, 24, 40, 0.1) 0px 4px 12px 0px",
      "line-height": "normal",
      "font-size": "14px",
    });
    expect(box).toMatchObject({
      "border-width": "1",
      "border-color": "#2563eb",
      shadow: "md",
      "line-height": "1.2",
    });
    expect(computedBox(undefined)).toEqual({});
  });
});

describe("面板重做（设计 §8）：单位、三种状态", () => {
  it("宽度能写百分比、字号能写 rem；px 只写数；单位不认识的不收", async () => {
    const { clampBox, boxChange, readBox, splitUnit } = await import("./container-style");
    expect(clampBox("width-px", "50%")).toEqual({ value: "50%", clamped: false });
    expect(clampBox("width-px", "150%")).toEqual({ value: "100%", clamped: true });
    expect(clampBox("width-px", "340px")).toEqual({ value: "340", clamped: false });
    expect(clampBox("font-size", "1.5rem")).toEqual({ value: "1.5rem", clamped: false });
    expect(clampBox("font-size", "2vw").value).toBeNull();
    expect(splitUnit("12.5px")).toEqual({ number: "12.5", unit: "" });
    expect(boxChange({}, "width-px", "50%", false).style).toEqual({ width: "50%" });
    expect(boxChange({}, "font-size", "1.5rem", true).attrs?.class).toBe("text-[1.5rem]");
    expect(readBox({ style: "width: 50%" })["width-px"]).toBe("50%");
    expect(readBox({ class: "w-[40%] text-[1.25rem]" })).toMatchObject({
      "width-px": "40%",
      "font-size": "1.25rem",
    });
  });
  it("写了的是 set；没写的显示实际的数，会继承的属性和父元素一样就是 inherited，其余 computed", async () => {
    const { fieldView } = await import("./container-style");
    const computed = { "font-size": "16", padding: "8", color: "#111111" };
    expect(fieldView("font-size", { "font-size": "18" }, computed, [])).toEqual({
      value: "18",
      origin: "set",
    });
    expect(fieldView("font-size", {}, computed, ["font-size"])).toEqual({
      value: "16",
      origin: "inherited",
    });
    expect(fieldView("color", {}, computed, ["font-size"])).toEqual({
      value: "#111111",
      origin: "computed",
    });

    expect(fieldView("padding", {}, computed, ["padding"]).origin).toBe("computed");
    expect(fieldView("margin", {}, computed, []).origin).toBe("none");
    expect(fieldView("padding", {}, computed, [], "script")).toEqual({
      value: "8",
      origin: "computed",
      locked: "script",
    });
  });
});
