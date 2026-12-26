




export type OfficeFormat = "xlsx" | "docx" | "pptx" | "md";

export type SavedAs = "original" | "patch" | "rewrite" | "new";


export const REWRITE_NOTICE = "rewritten";

export const KEPT_RESULTS_NOTICE = "kept-file-results";

export const MEDIA_TYPES: Record<OfficeFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  md: "text/markdown;charset=utf-8",
};






export const CONVERT_TO: Record<string, "xlsx" | "docx"> = {
  csv: "xlsx",
  tsv: "xlsx",
  ods: "xlsx",
  xls: "xlsx",
  doc: "docx",
  odt: "docx",
  rtf: "docx",
};

export function extensionOf(name: string): string {
  const at = name.lastIndexOf(".");
  return at < 0 ? "" : name.slice(at + 1).toLowerCase();
}


export function officeFormatOf(name: string): OfficeFormat | "convert" | null {
  const ext = extensionOf(name);
  if (ext === "xlsx" || ext === "xlsm") return "xlsx";
  if (ext === "docx") return "docx";
  if (ext === "pptx") return "pptx";
  if (ext === "md" || ext === "markdown") return "md";
  if (Object.hasOwn(CONVERT_TO, ext)) return "convert";
  return null;
}
