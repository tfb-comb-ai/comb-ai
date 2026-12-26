




import { api } from "@/lib/api";
import type { NativeQueryResult } from "@/lib/contracts.gen";

import { columnLetter, type Cell as Scalar } from "../blank";
import { valuesFromRows, type SheetSource } from "./sources";

type Box = { startRow: number; startColumn: number; endRow: number; endColumn: number };

const columnIndex = (letters: string) =>
  [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;


export function parseRangeA1(text: string): Box | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(
    text.replace(/^.*!/, "").trim(),
  );
  if (!m) return null;
  const [r0, c0] = [Number(m[2]) - 1, columnIndex(m[1]!)];
  const [r1, c1] = m[3] ? [Number(m[4]) - 1, columnIndex(m[3])] : [r0, c0];
  return {
    startRow: Math.min(r0, r1),
    startColumn: Math.min(c0, c1),
    endRow: Math.max(r0, r1),
    endColumn: Math.max(c0, c1),
  };
}

export function rangeA1(box: Box): string {
  const a = `${columnLetter(box.startColumn)}${box.startRow + 1}`;
  const b = `${columnLetter(box.endColumn)}${box.endRow + 1}`;
  return a === b ? a : `${a}:${b}`;
}

export type RefreshPlan = {

  range: string;
  values: Scalar[][];

  whole: string;
  rows: number;

  truncated: boolean;
};

const MAX_ROWS = 5000;

export async function rerun(source: SheetSource): Promise<NativeQueryResult> {
  if (!source.request) throw new Error("no request");
  return api.post<NativeQueryResult>("/query", source.request);
}


export function planRefresh(source: SheetSource, result: NativeQueryResult): RefreshPlan {
  const box = parseRangeA1(source.range);
  if (!box) throw new Error(`bad range: ${source.range}`);
  const rows = (Array.isArray(result.data) ? result.data : []) as Record<string, unknown>[];
  const width = box.endColumn - box.startColumn + 1;
  const columns = source.columns?.length
    ? source.columns
    : Object.keys(rows[0] ?? {}).slice(0, width);
  const body = valuesFromRows(rows.slice(0, MAX_ROWS), columns);
  const top = box.startRow + (source.header ? 1 : 0);
  const oldRows = box.endRow - top + 1;

  const height = Math.max(body.length, oldRows, 1);
  const cols = Math.max(columns.length, 1);
  const values: Scalar[][] = Array.from({ length: height }, (_, r) =>
    Array.from({ length: cols }, (_, c) => body[r]?.[c] ?? null),
  );
  const newEnd = top + Math.max(body.length, 1) - 1;
  return {
    range: rangeA1({
      startRow: top,
      startColumn: box.startColumn,
      endRow: top + height - 1,
      endColumn: box.startColumn + cols - 1,
    }),
    values,
    whole: rangeA1({
      startRow: box.startRow,
      startColumn: box.startColumn,
      endRow: newEnd,
      endColumn: box.startColumn + cols - 1,
    }),
    rows: body.length,
    truncated: Boolean(result.next_cursor) || rows.length > MAX_ROWS,
  };
}
