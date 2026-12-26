import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TileTitleEditor } from "./tile-title-editor";
import {
  FONT_SIZE,
  FONT_STACKS,
  TITLE_TOKEN,
  headerFontSize,
  readTitleStyle,
  resolveTitle,
  sanitizeTitleStyle,
  storedTitleStyle,
  titleStyleCss,
} from "./tile-title";

describe("看板图块标题样式：读取与存储", () => {
  it("没设过样式（含旧文档）= 空样式：标题栏采用紧凑默认字号，但不写进文档", () => {
    expect(readTitleStyle({})).toEqual({});
    expect(readTitleStyle(undefined)).toEqual({});
    expect(readTitleStyle({ title: "x", hideTitle: false })).toEqual({});
    expect(titleStyleCss({})).toEqual({});
    expect(headerFontSize({})).toBe("14px");
    expect(storedTitleStyle({})).toBeUndefined();
  });

  it("只存和默认不同的字段：默认字号 / 字重 / 靠左 / 无斜体下划线都不写", () => {
    expect(
      storedTitleStyle({
        fontSize: FONT_SIZE.default,
        fontWeight: 600,
        align: "left",
        italic: false,
        underline: false,
      }),
    ).toBeUndefined();
    expect(
      storedTitleStyle({
        fontSize: 28,
        fontFamily: "serif",
        fontWeight: 700,
        italic: true,
        underline: true,
        color: "#dc2626",
        align: "center",
      }),
    ).toEqual({
      fontSize: 28,
      fontFamily: "serif",
      fontWeight: 700,
      italic: true,
      underline: true,
      color: "#dc2626",
      align: "center",
    });
  });

  it("旧文档显式设置的 16px 仍保留，不随默认字号缩小", () => {
    const properties = { titleStyle: { fontSize: 16, color: "#2563eb", fontWeight: 700 } };
    const style = readTitleStyle(properties);
    expect(style).toEqual(properties.titleStyle);
    expect(storedTitleStyle(style)).toEqual(properties.titleStyle);
    expect(headerFontSize(style)).toBe("16px");
  });

  it("字号取整并夹在范围内；不是数字的丢掉", () => {
    expect(sanitizeTitleStyle({ fontSize: 3 }).fontSize).toBe(FONT_SIZE.min);
    expect(sanitizeTitleStyle({ fontSize: 500 }).fontSize).toBe(FONT_SIZE.max);
    expect(sanitizeTitleStyle({ fontSize: 22.6 }).fontSize).toBe(23);
    for (const bad of ["20", NaN, Infinity, null, {}, [20]])
      expect(sanitizeTitleStyle({ fontSize: bad }).fontSize).toBeUndefined();
  });

  it("文档里读到的值来自外部（旧版本、导入、手改）：认不出的字段逐个丢掉，不抛错、不拼出怪样式", () => {
    const style = sanitizeTitleStyle({
      fontFamily: "Comic Sans; background:url(http://evil)",
      fontWeight: 900,
      italic: "yes",
      underline: 1,
      color: "red; position:fixed",
      align: "justify",
      extra: "x",
    });
    expect(style).toEqual({});
    for (const bad of [null, 42, "x", [], undefined]) expect(sanitizeTitleStyle(bad)).toEqual({});

    expect(sanitizeTitleStyle({ color: "#abc" }).color).toBe("#abc");
    expect(sanitizeTitleStyle({ color: "#AABBCC" }).color).toBe("#aabbcc");
    expect(sanitizeTitleStyle({ color: "#aabbccdd" }).color).toBeUndefined();
    expect(sanitizeTitleStyle({ color: "rgb(1,2,3)" }).color).toBeUndefined();
  });

  it("上一版的字号档位（titleSize）仍然认：小 14 / 大 20 / 特大 24；titleStyle 里有字号时以它为准", () => {
    expect(readTitleStyle({ titleSize: "sm" })).toEqual({ fontSize: 14 });
    expect(readTitleStyle({ titleSize: "lg" })).toEqual({ fontSize: 20 });
    expect(readTitleStyle({ titleSize: "xl" })).toEqual({ fontSize: 24 });
    expect(readTitleStyle({ titleSize: "md" })).toEqual({});
    expect(readTitleStyle({ titleSize: "huge" })).toEqual({});
    expect(
      readTitleStyle({ titleSize: "xl", titleStyle: { fontSize: 30, color: "#111" } }),
    ).toEqual({
      fontSize: 30,
      color: "#111",
    });
    expect(headerFontSize(readTitleStyle({ titleSize: "xl", titleStyle: { fontSize: 14 } }))).toBe(
      "14px",
    );
  });
});

describe("看板图块标题样式：渲染", () => {
  it("样式转成行内样式：字号 px、字体族、字重、斜体、下划线、颜色、对齐", () => {
    expect(
      titleStyleCss({
        fontSize: 28,
        fontFamily: "mono",
        fontWeight: 400,
        italic: true,
        underline: true,
        color: "#2563eb",
        align: "right",
      }),
    ).toEqual({
      fontSize: "28px",
      fontFamily: FONT_STACKS.mono,
      fontWeight: 400,
      fontStyle: "italic",
      textDecoration: "underline",
      color: "#2563eb",
      textAlign: "right",
    });
    expect(titleStyleCss({ align: "center" })).toEqual({ textAlign: "center" });
    expect(headerFontSize({ fontSize: 28 })).toBe("28px");
  });

  it.each([
    [undefined, "font-size:14px;font-weight:600;line-height:1.4", "14"],
    [
      { fontSize: 64, color: "#2563eb" },
      "font-size:64px;font-weight:600;line-height:1.4;color:#2563eb",
      "64",
    ],
  ] as const)("编辑器的字号控件与预览保持一致：%j", (titleStyle, previewStyle, inputValue) => {
    const markup = renderToStaticMarkup(
      createElement(
        MantineProvider,
        null,
        createElement(TileTitleEditor, {
          value: { title: "预览标题", hideTitle: false, titleStyle },
          onChange: () => {},
        }),
      ),
    );
    expect(markup).toContain(`style="${previewStyle}"`);
    expect(markup).toContain(`value="${inputValue}"`);
  });
});

describe("看板图块标题：用原标题，或覆盖，或在覆盖里引用原标题", () => {
  it("{title} 代表原标题（图表自己的名称）；没有原标题可引用时保持原样", () => {
    expect(TITLE_TOKEN).toBe("{title}");
    expect(resolveTitle("华东 · {title}", "月度成交金额")).toBe("华东 · 月度成交金额");
    expect(resolveTitle("{title}（{title}）", "A")).toBe("A（A）");
    expect(resolveTitle("普通标题", "月度成交金额")).toBe("普通标题");
    expect(resolveTitle("华东 · {title}", undefined)).toBe("华东 · {title}");
    expect(resolveTitle("华东 · {title}", "")).toBe("华东 · ");
  });
});
