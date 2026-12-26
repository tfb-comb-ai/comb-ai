import JSZip from "jszip";

import { documentToDocx } from "./vendor/what-iff/docx/docx-export";
import { docxToDocument, type DocxImportResult } from "./vendor/what-iff/docx/docx-import";
import type { DocDocument } from "./vendor/what-iff/docx/univer-doc-types";
import type { FidelityReport } from "./vendor/what-iff/shared/fidelity";
import type { UniverWorkbook } from "./vendor/what-iff/xlsx/univer-sheet-types";
import { sheetToCsv, workbookToXlsx } from "./vendor/what-iff/xlsx/xlsx-export";
import { xlsxToWorkbook, type XlsxImportResult } from "./vendor/what-iff/xlsx/xlsx-import";
import type { PreservedParts } from "./vendor/what-iff/xlsx/xlsx-preserve";
import { fixDocxDocument } from "./docx-fixes";
import { REWRITE_NOTICE, type SavedAs } from "./formats";
import { patchXlsx } from "./xlsx-patch";

export {
  extensionOf,
  MEDIA_TYPES,
  officeFormatOf,
  REWRITE_NOTICE,
  type OfficeFormat,
  type SavedAs,
} from "./formats";





export async function importXlsx(
  bytes: Uint8Array,
  name: string,
  options: { chartPictures?: boolean } = {},
): Promise<XlsxImportResult> {
  return xlsxToWorkbook(bytes, { id: "workbook", name, ...options });
}





export async function checkXlsx(bytes: Uint8Array): Promise<void> {
  const zip = await JSZip.loadAsync(bytes);
  if (!zip.file("xl/workbook.xml"))
    throw new Error("not an xlsx workbook (xl/workbook.xml missing)");
}

export interface XlsxSaveInput {

  original: Uint8Array;

  baseline: UniverWorkbook;
  current: UniverWorkbook;
  preserved: PreservedParts | null;
}

export interface SaveOutput {
  bytes: Uint8Array;
  savedAs: SavedAs;
  report: FidelityReport;

  cells?: number;

  slides?: number;
}





export async function saveXlsx(input: XlsxSaveInput): Promise<SaveOutput> {
  const patched = await patchXlsx(input.original, input.baseline, input.current);
  if (patched)
    return {
      bytes: patched.bytes,
      savedAs: patched.cells ? "patch" : "original",
      cells: patched.cells,
      report: {
        dropped: [],
        warnings: patched.warnings.map((feature) => ({ feature, where: "", count: 1 })),
      },
    };
  const out = await workbookToXlsx(input.current, input.preserved);
  return {
    bytes: out.bytes,
    savedAs: "rewrite",
    report: {
      dropped: out.report.dropped,
      warnings: [{ feature: REWRITE_NOTICE, where: "", count: 1 }, ...out.report.warnings],
    },
  };
}

export async function importDocx(bytes: Uint8Array, name: string): Promise<DocxImportResult> {
  const result = await docxToDocument(bytes, { id: "document", name });
  return { ...result, document: fixDocxDocument(result.document) };
}

export interface DocxSaveInput {
  original: Uint8Array;
  current: DocDocument;
  imported: Pick<DocxImportResult, "comments" | "unplacedComments">;
}


export async function saveDocx(input: DocxSaveInput): Promise<SaveOutput> {
  const out = await documentToDocx(input.current, input.original, {
    comments: input.imported.comments,
    keepComments: input.imported.unplacedComments,
  });
  return { bytes: out.bytes, savedAs: "patch", report: out.report };
}


export function workbookSheetCsv(book: UniverWorkbook, sheetId: string): string {
  const sheet = book.sheets[sheetId];
  return sheet ? "﻿" + sheetToCsv(sheet) : "";
}
