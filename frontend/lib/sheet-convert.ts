






import type { DatasetColumn, DatasetSpec, SheetPreview } from "./contracts.gen";


export const headerOf = (column: Pick<DatasetColumn, "column" | "label">) =>
  column.label || column.column;


export const nameKey = (name: string) => name.trim().toLowerCase();



export type Advice =
  | { kind: "empty"; params: Record<string, never> }
  | { kind: "single_row"; params: Record<string, never> }

  | { kind: "header_suspect"; params: { columns: string[] } }

  | { kind: "same_columns"; params: { others: string[] } }

  | { kind: "mostly_numeric_text"; params: { column: string; nonNumeric: number } };


const PLACEHOLDER = /^列\d+$/;
const NUMBER_HEADER = /^[-+]?\d+(\.\d+)?$/;

const DATE_HEADER =
  /^\d{4}([-/.]\d{1,2}([-/.]\d{1,2})?|年\d{1,2}月(\d{1,2}日)?)([ T]\d{1,2}:\d{2}(:\d{2})?)?$/;

const NUMBER_VALUE = /^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$|^[-+]?\.\d+$/;

const suspectHeader = (name: string) =>
  PLACEHOLDER.test(name) || NUMBER_HEADER.test(name) || DATE_HEADER.test(name);

function isNumber(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" && NUMBER_VALUE.test(value.trim());
}

const blank = (value: unknown) =>
  value === null || value === undefined || (typeof value === "string" && !value.trim());

export function sheetAdvice(sheets: readonly SheetPreview[]): Record<string, Advice[]> {
  const headerSets = sheets.map((s) =>
    [...new Set((s.columns ?? []).map(headerOf))].sort().join("\u0000"),
  );
  const out: Record<string, Advice[]> = {};
  sheets.forEach((s, index) => {
    const advice: Advice[] = [];
    if (s.row_count === 0) advice.push({ kind: "empty", params: {} });
    if (s.row_count === 1) advice.push({ kind: "single_row", params: {} });

    const headers = (s.columns ?? []).map(headerOf);
    const suspect = headers.filter(suspectHeader);

    if (suspect.length * 2 > headers.length) {
      advice.push({ kind: "header_suspect", params: { columns: suspect } });
    }

    const others = sheets
      .filter((_, i) => i !== index && headerSets[i] === headerSets[index] && headers.length > 0)
      .map((o) => o.name);
    if (others.length) advice.push({ kind: "same_columns", params: { others } });

    for (const column of s.columns ?? []) {
      if (column.type !== "string") continue;
      const values = (s.rows ?? []).map((row) => row[headerOf(column)]).filter((v) => !blank(v));
      const numeric = values.filter(isNumber).length;
      const nonNumeric = values.length - numeric;

      if (values.length && nonNumeric > 0 && numeric >= values.length * 0.8) {
        advice.push({
          kind: "mostly_numeric_text",
          params: { column: headerOf(column), nonNumeric },
        });
      }
    }
    out[s.name] = advice;
  });
  return out;
}



export type PlannedTable = {
  sheet: string;

  name: string;

  existing: DatasetSpec | null;

  defaultChecked: boolean;
};

export function tablePlan(
  fileName: string,
  sheets: readonly SheetPreview[],
  taken: ReadonlyMap<string, DatasetSpec>,
): PlannedTable[] {
  const base = fileName.replace(/\.[^.]+$/, "") || fileName;
  const names = new Set(taken.keys());
  return sheets.map((s) => {
    const original = sheets.length === 1 ? base : `${base} - ${s.name}`;
    const existing = taken.get(nameKey(original)) ?? null;
    const name = renamed(original, names);
    names.add(nameKey(name));
    return { sheet: s.name, name, existing, defaultChecked: s.row_count > 0 };
  });
}


export function sameName(name: string, existing: readonly DatasetSpec[]): DatasetSpec | null {
  const key = nameKey(name);
  return existing.find((d) => nameKey(d.name) === key) ?? null;
}





export function overwriteFit(
  sheet: Pick<SheetPreview, "columns">,
  table: Pick<DatasetSpec, "columns">,
): { ok: boolean; missing: string[]; extra: string[] } {
  const headers = (sheet.columns ?? []).map(headerOf);
  const wanted = (table.columns ?? []).map(headerOf);
  const missing = wanted.filter((h) => !headers.includes(h));
  const extra = headers.filter((h) => !wanted.includes(h));
  return { ok: missing.length === 0, missing, extra };
}


export function renamed(name: string, names: { has(key: string): boolean }): string {
  if (!names.has(nameKey(name))) return name;
  for (let n = 2; ; n++) {
    const next = `${name} (${n})`;
    if (!names.has(nameKey(next))) return next;
  }
}



export const CONVERT_STAGES = [

  "created_pending",

  "requested",

  "applying",

  "importing",
  "done",
  "failed",
] as const;
export type ConvertStage = (typeof CONVERT_STAGES)[number];


export const CONVERT_FAILURES = [

  "blocked",

  "apply",

  "returned",

  "withdrawn",

  "import",

  "missing",

  "interrupted",

  "error",
] as const;
export type ConvertFailure = (typeof CONVERT_FAILURES)[number];

export type ConvertTable = {
  sheet: string;
  code: string;
  name: string;





  mode: "new" | "overwrite" | "retype";
  stage: ConvertStage;
  applyId?: string;
  requestId?: string;
  jobId?: string;
  failure?: ConvertFailure;
  error?: string;
};

export type ConvertRecord = {

  spaceId: string | null;

  dismissed?: boolean;
  tables: ConvertTable[];
};

export const convertKey = (sessionId: string, attachmentId: string) =>
  `shuzi.sheetConvert.v1:${sessionId}:${attachmentId}`;

const OPTIONAL = ["applyId", "requestId", "jobId", "error"] as const;


function cleanTable(raw: unknown): ConvertTable | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.sheet !== "string" || typeof t.code !== "string" || typeof t.name !== "string") {
    return null;
  }
  if (t.mode !== "new" && t.mode !== "overwrite" && t.mode !== "retype") return null;
  if (!CONVERT_STAGES.includes(t.stage as ConvertStage)) return null;
  const out: ConvertTable = {
    sheet: t.sheet,
    code: t.code,
    name: t.name,
    mode: t.mode,
    stage: t.stage as ConvertStage,
  };
  for (const key of OPTIONAL) {
    if (t[key] === undefined) continue;
    if (typeof t[key] !== "string") return null;
    out[key] = t[key] as string;
  }
  if (t.failure !== undefined) {
    if (!CONVERT_FAILURES.includes(t.failure as ConvertFailure)) return null;
    out.failure = t.failure as ConvertFailure;
  }
  return out;
}

function cleanRecord(raw: unknown): ConvertRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.spaceId !== null && typeof r.spaceId !== "string") return null;
  if (!Array.isArray(r.tables)) return null;
  const tables = r.tables.map(cleanTable);
  if (tables.some((t) => t === null)) return null;
  return {
    spaceId: r.spaceId,
    ...(r.dismissed === true ? { dismissed: true } : {}),
    tables: tables as ConvertTable[],
  };
}

export function loadConvert(sessionId: string, attachmentId: string): ConvertRecord | null {
  return loadRecordAt(convertKey(sessionId, attachmentId));
}

export function saveConvert(sessionId: string, attachmentId: string, record: ConvertRecord): void {
  saveRecordAt(convertKey(sessionId, attachmentId), record);
}


export function loadRecordAt(key: string): ConvertRecord | null {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : cleanRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveRecordAt(key: string, record: ConvertRecord): void {
  const clean = cleanRecord(record);
  if (!clean) return;
  try {
    localStorage.setItem(key, JSON.stringify(clean));
  } catch {

  }
}




export const isSheetFile = (name: string) => /\.(xlsx|xlsm|csv)$/i.test(name.trim());





export type ConvertSummary =
  | { kind: "running"; count: number }
  | { kind: "failed"; count: number; first: ConvertTable }
  | { kind: "requested"; count: number }
  | { kind: "paused"; count: number }
  | { kind: "done"; count: number };

const IN_PROGRESS: readonly ConvertStage[] = ["created_pending", "applying", "importing"];

export function convertSummary(
  tables: readonly ConvertTable[],
  running: boolean,
): ConvertSummary | null {
  if (!tables.length) return null;
  if (running) return { kind: "running", count: tables.length };
  const failed = tables.filter((t) => t.stage === "failed");
  if (failed.length) return { kind: "failed", count: failed.length, first: failed[0]! };
  const requested = tables.filter((t) => t.stage === "requested").length;
  if (requested) return { kind: "requested", count: requested };
  const paused = tables.filter((t) => IN_PROGRESS.includes(t.stage)).length;
  if (paused) return { kind: "paused", count: paused };
  return { kind: "done", count: tables.length };
}






export function tableAction(
  table: Pick<ConvertTable, "stage" | "mode">,
  options: { running: boolean; exists: boolean },
): "continue" | "reimport" | "reconvert" | null {
  if (options.running) return null;
  switch (table.stage) {
    case "requested":
    case "applying":
    case "importing":
      return "continue";
    case "created_pending":

      return table.mode === "overwrite" ? "continue" : table.mode === "retype" ? null : "reconvert";
    default:
      return options.exists ? "reimport" : "reconvert";
  }
}





export function retypedColumns(
  before: readonly DatasetColumn[],
  after: readonly DatasetColumn[],
): string[] {
  const old = new Map(before.map((c) => [c.column, c.type]));
  return after.filter((c) => old.has(c.column) && old.get(c.column) !== c.type).map(headerOf);
}

const CODE_EDIT = ["code.edit", "code.review", "code.admin"];





export function canConvertInto(
  space: { archived: boolean; via_admin?: boolean | null; permissions: readonly string[] },
  admin: boolean,
): boolean {
  if (space.archived || space.via_admin) return false;
  if (admin) return true;
  return (
    space.permissions.includes("tables.create") &&
    space.permissions.some((permission) => CODE_EDIT.includes(permission))
  );
}


export const inFlightRows = (tables: readonly ConvertTable[]) =>
  tables.filter(
    (t) => t.stage === "requested" || t.stage === "applying" || t.stage === "importing",
  );
