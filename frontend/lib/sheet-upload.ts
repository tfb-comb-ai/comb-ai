import { isSheetFile } from "./sheet-convert";







export type SheetUse = "online" | "table" | "both";


export function splitSheets(files: File[]): { sheets: File[]; rest: File[] } {
  const sheets: File[] = [];
  const rest: File[] = [];
  for (const file of files) (isSheetFile(file.name) ? sheets : rest).push(file);
  return { sheets, rest };
}


export function defaultUse(names: string[]): SheetUse {
  return names.length > 0 && names.every((name) => /\.csv$/i.test(name.trim()))
    ? "table"
    : "online";
}

export const wantsOnline = (use: SheetUse) => use !== "table";
export const wantsTable = (use: SheetUse) => use !== "online";
