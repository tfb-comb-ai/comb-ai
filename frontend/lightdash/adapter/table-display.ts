import type { CSSProperties } from "react";

export const TABLE_FONT_SIZE = { min: 10, max: 20, default: 12 } as const;

export type TableDisplay = {
  fontSize: number;
  lineHeight: number;
  verticalPadding: number;
  horizontalPadding: number;
  rowHeight: number;
};

export function normalizeTableFontSize(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(TABLE_FONT_SIZE.max, Math.max(TABLE_FONT_SIZE.min, Math.round(value)))
    : TABLE_FONT_SIZE.default;
}

export function tableFontSizeInput(value: unknown): number | undefined {
  return typeof value === "number" && value >= TABLE_FONT_SIZE.min && value <= TABLE_FONT_SIZE.max
    ? normalizeTableFontSize(value)
    : undefined;
}

export function getTableDisplay(fontSize?: unknown): TableDisplay {
  const normalized = normalizeTableFontSize(fontSize);
  const lineHeight = Math.ceil(normalized * 1.5);
  return {
    fontSize: normalized,
    lineHeight,
    verticalPadding: 4,
    horizontalPadding: 8,
    rowHeight: lineHeight + 8,
  };
}

export function tableDisplayStyle(
  display: TableDisplay,
): CSSProperties & Record<`--${string}`, string> {
  return {
    "--shuzi-table-font-size": `${display.fontSize}px`,
    "--shuzi-table-line-height": `${display.lineHeight}px`,
    "--shuzi-table-row-height": `${display.rowHeight}px`,
    "--shuzi-table-padding-y": `${display.verticalPadding}px`,
    "--shuzi-table-padding-x": `${display.horizontalPadding}px`,
    "--lt-cell-height": `${display.rowHeight}px`,
  };
}
