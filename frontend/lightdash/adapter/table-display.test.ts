import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const loadDisplay = async () => {
  expect(existsSync(new URL("./table-display.ts", import.meta.url))).toBe(true);
  return import("./table-display");
};

describe("table display geometry", () => {
  it("defaults existing charts to readable, compact 12px rows", async () => {
    const { getTableDisplay } = await loadDisplay();
    expect(getTableDisplay()).toEqual({
      fontSize: 12,
      lineHeight: 18,
      verticalPadding: 4,
      horizontalPadding: 8,
      rowHeight: 26,
    });
  });

  it("normalizes persisted font sizes without accepting arbitrary CSS", async () => {
    const { normalizeTableFontSize } = await loadDisplay();
    expect(normalizeTableFontSize(9)).toBe(10);
    expect(normalizeTableFontSize(21)).toBe(20);
    expect(normalizeTableFontSize(14.6)).toBe(15);
    for (const invalid of [undefined, null, NaN, Infinity, "20", {}, "12px;display:none"])
      expect(normalizeTableFontSize(invalid)).toBe(12);
  });

  it("uses one geometry for typography, actual rows and virtual estimates", async () => {
    const { getTableDisplay, tableDisplayStyle } = await loadDisplay();
    for (let fontSize = 10; fontSize <= 20; fontSize += 1) {
      const display = getTableDisplay(fontSize);
      expect(display.lineHeight).toBe(Math.ceil(fontSize * 1.5));
      expect(display.rowHeight).toBe(display.lineHeight + 8);
      expect(tableDisplayStyle(display)).toMatchObject({
        "--shuzi-table-font-size": `${fontSize}px`,
        "--shuzi-table-line-height": `${display.lineHeight}px`,
        "--shuzi-table-row-height": `${display.rowHeight}px`,
        "--lt-cell-height": `${display.rowHeight}px`,
      });
    }
  });

  it("keeps incomplete keyboard input local until it reaches a valid font size", async () => {
    const { tableFontSizeInput } = await loadDisplay();
    expect(tableFontSizeInput(1)).toBeUndefined();
    expect(tableFontSizeInput(2)).toBeUndefined();
    expect(tableFontSizeInput(12)).toBe(12);
    expect(tableFontSizeInput(20)).toBe(20);
    for (const incomplete of ["", "1", "12px", 21, NaN])
      expect(tableFontSizeInput(incomplete)).toBeUndefined();
  });

  it("shares selected font size with both renderers through context", async () => {
    await loadDisplay();
    const { TableDisplayProvider, useTableDisplay } = await import("./table-display-context");
    const Probe = () => {
      const display = useTableDisplay();
      return createElement("output", null, `${display.fontSize}/${display.rowHeight}`);
    };
    expect(renderToStaticMarkup(createElement(Probe))).toBe("<output>12/26</output>");
    expect(
      renderToStaticMarkup(
        createElement(TableDisplayProvider, { fontSize: 20 }, createElement(Probe)),
      ),
    ).toBe("<output>20/38</output>");
  });
});

describe("table display integration", () => {
  it("persists font size through the chart config whitelist", () => {
    const hook = source("../frontend/hooks/tableVisualization/useTableConfig.ts");
    expect(source("../common/types/savedCharts.ts")).toContain("fontSize?: number");
    expect(hook).toContain("tableChartConfig?.fontSize");
    expect(hook.slice(hook.indexOf("const validConfig:"))).toMatch(/fontSize/);
    expect(hook).toContain("setFontSize");
    expect(
      source("../frontend/components/VisualizationConfigs/TableConfigPanel/GeneralSettings.tsx"),
    ).toContain("TableDisplayEditor");
  });

  it("updates both virtualizers and pivot sticky geometry on size changes", () => {
    const regular = source("../frontend/components/common/Table/ScrollableTable/TableBody.tsx");
    const pivot = source("../frontend/components/common/PivotTable/index.tsx");
    const lightTable = source("../frontend/components/common/LightTable/index.tsx");
    for (const content of [regular, pivot]) {
      expect(content).toContain("estimateSize: () => rowHeight");
      expect(content).toContain("rowVirtualizer.measure()");
    }
    expect(regular).not.toContain("calc(${ROW_HEIGHT_PX}px - 17px)");
    expect(pivot).toContain("ref={rowVirtualizer.measureElement}");
    expect(pivot).toContain("data-index={renderIndex}");
    expect(lightTable).not.toContain("index * CELL_HEIGHT");
    expect(lightTable).toContain("index * rowHeight");
  });

  it("scopes typography to table cells without resizing virtual padding rows", async () => {
    await loadDisplay();
    const css = source("./table-display.module.css");
    expect(css).toContain("tr[data-index] > td");
    expect(css).toContain("table thead td");
    expect(css).toContain("table tfoot td");
    expect(css).toContain("--shuzi-table-font-size");
    expect(css).toContain("--shuzi-table-row-height");
    expect(css).not.toMatch(/font-weight:|color:|text-align:/);
    expect(css).toMatch(/\.scope table th,\s*\.scope table thead td\s*\{\s*white-space: pre;/);
    expect(source("../frontend/components/common/Table/ScrollableTable/TableBody.tsx")).toContain(
      "padding: 0",
    );
    expect(source("../frontend/components/SimpleTable/index.tsx")).toContain(
      "pb={showResultsTotal ? 'xl' : 0}",
    );
  });
});
