

import type { ResultRow } from "@lightdash/common";

export type CsvColumn = { id: string; label: string; temporal?: "date" | "timestamp" };


const BOM = String.fromCharCode(0xfeff);

const field = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);



const defuse = (text: string) => (/^[=@\t\r]/.test(text) ? `'${text}` : text);




function temporal(raw: unknown, kind: "date" | "timestamp"): string | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const text = String(raw);
  const d = new Date(/(Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`);
  if (Number.isNaN(d.getTime())) return undefined;
  const iso = d.toISOString();
  return kind === "date" ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 23)}`;
}



export function cellOf(row: ResultRow, c: CsvColumn, onlyRaw: boolean): string {
  const v = row[c.id]?.value;
  if (v?.raw === null || v?.raw === undefined) return "";
  const time = c.temporal ? temporal(v.raw, c.temporal) : undefined;
  const value = onlyRaw ? v.raw : v.formatted;
  return time ?? (typeof value === "string" ? value : String(value ?? ""));
}


export function toCsv(
  rows: ResultRow[],
  columns: CsvColumn[],
  options: { onlyRaw: boolean },
): string {
  const lines = [columns.map((c) => field(c.label)).join(",")];
  for (const row of rows)
    lines.push(columns.map((c) => field(defuse(cellOf(row, c, options.onlyRaw)))).join(","));
  return `${BOM}${lines.join("\r\n")}\r\n`;
}
