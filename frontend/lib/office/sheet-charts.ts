import type { ChartData } from "./vendor/what-iff/shared/chart-svg";
import {
  RESOURCE_DRAWINGS,
  type UniverDrawingsForSheet,
  type UniverWorkbook,
} from "./vendor/what-iff/xlsx/univer-sheet-types";








export function withoutChartPictures(book: UniverWorkbook): UniverWorkbook {
  const at = book.resources.findIndex((r) => r.name === RESOURCE_DRAWINGS);
  if (at < 0) return book;
  let parsed: Record<string, UniverDrawingsForSheet>;
  try {
    parsed = JSON.parse(book.resources[at]!.data) as Record<string, UniverDrawingsForSheet>;
  } catch {
    return book;
  }
  const kept: Record<string, UniverDrawingsForSheet> = {};
  for (const [sheet, drawings] of Object.entries(parsed)) {
    const order = drawings.order.filter((id) => !/^(chart|slicer)-/.test(id));
    if (!order.length) continue;
    kept[sheet] = {
      ...drawings,
      order,
      data: Object.fromEntries(order.map((id) => [id, drawings.data[id]!])),
    };
  }
  const resources = [...book.resources];
  if (Object.keys(kept).length) resources[at] = { ...resources[at]!, data: JSON.stringify(kept) };
  else resources.splice(at, 1);
  return { ...book, resources };
}


export function echartsOption(data: ChartData, textColor = "#333") {
  const round = data.type === "pie" || data.type === "doughnut";
  const labels = data.series[0]?.labels ?? [];
  const horizontal = data.type === "bar" && data.barDirection === "bar";
  const stack = data.grouping && data.grouping !== "standard" ? "total" : undefined;
  const base = {
    color: data.colors.length ? data.colors : undefined,
    animation: false,
    title: data.title
      ? { text: data.title, left: "center", top: 4, textStyle: { fontSize: 13, color: textColor } }
      : undefined,
    tooltip: { trigger: round ? "item" : "axis" },
    legend:
      data.legend !== false && (round || data.series.length > 1)
        ? { bottom: 0, type: "scroll", textStyle: { color: textColor } }
        : undefined,
    grid: { top: data.title ? 36 : 16, bottom: 36, left: 48, right: 16, containLabel: true },
  };
  if (round)
    return {
      ...base,
      series: data.series.slice(0, 1).map((s) => ({
        type: "pie",
        radius: data.type === "doughnut" ? ["40%", "68%"] : "65%",
        name: s.name,
        data: s.labels.map((name, i) => ({ name, value: s.values[i] ?? 0 })),
      })),
    };
  if (data.type === "radar")
    return {
      ...base,
      radar: { indicator: labels.map((name) => ({ name })) },
      series: [
        { type: "radar", data: data.series.map((s) => ({ name: s.name, value: s.values })) },
      ],
    };
  const category = { type: "category", data: labels, name: data.categoryAxisTitle };
  const value = { type: "value", name: data.valueAxisTitle };
  const kind = data.type === "area" ? "line" : data.type === "bubble" ? "scatter" : data.type;
  return {
    ...base,
    xAxis: horizontal ? value : category,
    yAxis: horizontal ? category : value,
    series: data.series.map((s) => ({
      type: kind,
      name: s.name,
      data: s.values,
      stack: kind === "bar" ? stack : undefined,
      areaStyle: data.type === "area" ? {} : undefined,
    })),
  };
}

type CellBox = { left: number; top: number; width: number; height: number };

export interface SheetLike {
  getMaxRows(): number;
  getMaxColumns(): number;
  getRange(row: number, col: number): { getCellRect(): CellBox };
  getSheet(): { getSnapshot(): unknown };
}








export function cellRect(sheet: SheetLike, row: number, col: number): CellBox {
  const maxRow = Math.max(0, sheet.getMaxRows() - 1);
  const maxCol = Math.max(0, sheet.getMaxColumns() - 1);
  const r = Math.min(row, maxRow);
  const c = Math.min(col, maxCol);
  const rect = sheet.getRange(r, c).getCellRect();
  const snapshot = sheet.getSheet().getSnapshot() as {
    defaultColumnWidth?: number;
    defaultRowHeight?: number;
  };
  const dw = snapshot.defaultColumnWidth ?? 88;
  const dh = snapshot.defaultRowHeight ?? 24;
  return {
    left: col > c ? rect.left + rect.width + (col - c - 1) * dw : rect.left,
    top: row > r ? rect.top + rect.height + (row - r - 1) * dh : rect.top,
    width: col > c ? dw : rect.width,
    height: row > r ? dh : rect.height,
  };
}
