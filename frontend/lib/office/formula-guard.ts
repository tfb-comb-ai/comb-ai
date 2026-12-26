













import type { UniverCell, UniverWorkbook } from "./vendor/what-iff/xlsx/univer-sheet-types";


export const ERROR_VALUE =
  /^#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|SPILL!|CALC!|CYCLE!|ERROR!|GETTING_DATA|CONNECT!|BLOCKED!|FIELD!|UNKNOWN!|BUSY!)$/;
export const isError = (v: unknown): boolean => typeof v === "string" && ERROR_VALUE.test(v);

const SET_RANGE_VALUES = "sheet.mutation.set-range-values";

const SHIFTING =
  /^sheet\.mutation\.(insert-row|insert-col|remove-rows|remove-col|move-rows|move-columns|move-range|reorder-range)$/;

export type UnsupportedKind = "external" | "table" | "function";
export interface Unsupported {
  kind: UnsupportedKind;

  name: string;
}


const stripStrings = (f: string) => f.replace(/"(?:[^"]|"")*"/g, '""');





export function unsupportedIn(formula: string, known: ReadonlySet<string>): Unsupported[] {
  const f = stripStrings(formula.replace(/^=/, ""));
  const out: Unsupported[] = [];
  const seen = new Set<string>();
  const add = (kind: UnsupportedKind, name: string) => {
    const key = `${kind}:${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, name });
  };

  for (const m of f.matchAll(/\[(\d+)\]/g)) add("external", `[${m[1]}]`);

  for (const m of f.matchAll(/([A-Za-z_一-鿿][\w.一-鿿]*)\[/g)) add("table", m[1]!);

  for (const m of f.matchAll(/(?:^|[^\w.!\]])((?:_xlfn\.|_xlws\.)?[A-Za-z][\w.]*)\(/g)) {
    const name = m[1]!.replace(/^_xl(?:fn|ws)\./, "").toUpperCase();
    if (!known.has(name)) add("function", name);
  }

  for (const m of f.matchAll(/\[\d+\]!([A-Za-z_][\w.]*)\(/g)) add("function", m[1]!.toUpperCase());
  return out;
}

export interface FormulaScan {

  formulas: number;

  unsupported: number;

  reasons: { kind: UnsupportedKind; name: string; cells: number }[];

  uncached: { sheetId: string; row: number; col: number }[];


  anyCached: boolean;
}

const hasCache = (cell: UniverCell) => cell.v !== undefined && cell.v !== null;


export function scanFormulas(book: UniverWorkbook, known: ReadonlySet<string>): FormulaScan {
  const reasons = new Map<string, { kind: UnsupportedKind; name: string; cells: number }>();
  const uncached: FormulaScan["uncached"] = [];
  let formulas = 0;
  let unsupported = 0;
  let anyCached = false;

  const memo = new Map<string, Unsupported[]>();
  for (const sheetId of book.sheetOrder ?? Object.keys(book.sheets)) {
    const sheet = book.sheets[sheetId];
    if (!sheet) continue;
    for (const [r, row] of Object.entries(sheet.cellData ?? {}))
      for (const [c, cell] of Object.entries(row ?? {})) {
        if (!cell?.f) continue;
        formulas++;
        if (hasCache(cell)) anyCached = true;
        const key = cell.f.replace(/\d+/g, "0");
        let found = memo.get(key);
        if (!found) {
          found = unsupportedIn(cell.f, known);
          memo.set(key, found);
        }
        if (found.length) {
          unsupported++;
          for (const u of found) {
            const k = `${u.kind}:${u.name}`;
            const entry = reasons.get(k) ?? { ...u, cells: 0 };
            entry.cells++;
            reasons.set(k, entry);
          }
        } else if (!hasCache(cell)) uncached.push({ sheetId, row: Number(r), col: Number(c) });
      }
  }
  return {
    formulas,
    unsupported,
    reasons: [...reasons.values()].sort((a, b) => b.cells - a.cells),
    uncached,
    anyCached,
  };
}

type CellMatrix = Record<number, Record<number, Partial<UniverCell> | null | undefined>>;
const formulaKey = (cell: Partial<UniverCell> | null | undefined) =>
  `${cell?.f ?? ""}|${cell?.si ?? ""}`;






export function keepCachedResults(
  cellValue: CellMatrix,
  baseline: UniverWorkbook["sheets"][string] | undefined,
  formulaNow: (row: number, col: number) => string,
  kept: Set<string>,
): number {
  let n = 0;
  for (const [r, row] of Object.entries(cellValue ?? {}))
    for (const [c, cell] of Object.entries(row ?? {})) {
      if (!cell) continue;
      const key = `${r}:${c}`;
      if (!isError(cell.v)) {
        kept.delete(key);
        continue;
      }
      const before = baseline?.cellData?.[Number(r)]?.[Number(c)];
      if (!before?.f || !hasCache(before) || isError(before.v)) continue;
      if (formulaNow(Number(r), Number(c)) !== formulaKey(before)) continue;
      cell.v = before.v;
      cell.t = before.t;
      kept.add(key);
      n++;
    }
  return n;
}






export function restoreCachedErrors(
  baseline: UniverWorkbook,
  current: UniverWorkbook,
  shifted: ReadonlySet<string> = new Set(),
): { book: UniverWorkbook; restored: string[] } {
  const restored: string[] = [];
  let sheets: UniverWorkbook["sheets"] | null = null;
  for (const [sheetId, sheet] of Object.entries(current.sheets)) {
    const base = baseline.sheets[sheetId];
    if (!base || shifted.has(sheetId)) continue;
    let cellData: typeof sheet.cellData | null = null;
    for (const [r, row] of Object.entries(sheet.cellData ?? {}))
      for (const [c, cell] of Object.entries(row ?? {})) {
        if (!cell || !isError(cell.v)) continue;
        const before = base.cellData?.[Number(r)]?.[Number(c)];
        if (!before?.f || !hasCache(before) || isError(before.v)) continue;
        if (formulaKey(cell) !== formulaKey(before)) continue;
        cellData ??= { ...sheet.cellData };
        cellData[Number(r)] = {
          ...cellData[Number(r)],
          [Number(c)]: { ...cell, v: before.v, t: before.t },
        };
        restored.push(`${sheet.name}!${a1(Number(r), Number(c))}`);
      }
    if (cellData) {
      sheets ??= { ...current.sheets };
      sheets[sheetId] = { ...sheet, cellData };
    }
  }
  return { book: sheets ? { ...current, sheets } : current, restored };
}

function a1(row: number, col: number): string {
  let n = col + 1;
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return `${s}${row + 1}`;
}

interface CommandLike {
  id: string;
  params?: unknown;
}
interface CommandServiceLike {
  beforeCommandExecuted(
    listener: (command: CommandLike, options?: Record<string, unknown>) => void,
  ): {
    dispose(): void;
  };
  onCommandExecuted(listener: (command: CommandLike, options?: Record<string, unknown>) => void): {
    dispose(): void;
  };
}
interface WorkbookLike {
  getSheetBySheetId(
    id: string,
  ): { getCellRaw(row: number, col: number): Partial<UniverCell> | null | undefined } | null;
}

export interface FormulaGuard {

  readonly kept: Map<string, Set<string>>;

  readonly shifted: Set<string>;

  count(): number;

  isKept(sheetId: string, row: number, col: number): boolean;

  subscribe(listener: () => void): () => void;
  dispose(): void;
}





export function installFormulaGuard(
  commands: CommandServiceLike,
  workbook: () => WorkbookLike | null,
  baseline: UniverWorkbook,
): FormulaGuard {
  const kept = new Map<string, Set<string>>();
  const shifted = new Set<string>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const before = commands.beforeCommandExecuted((command, options) => {
    if (command.id !== SET_RANGE_VALUES || !options?.applyFormulaCalculationResult) return;
    const params = command.params as { subUnitId?: string; cellValue?: CellMatrix } | undefined;
    const sheetId = params?.subUnitId;
    if (!sheetId || !params?.cellValue || shifted.has(sheetId)) return;
    const sheet = workbook()?.getSheetBySheetId(sheetId) ?? null;
    let set = kept.get(sheetId);
    if (!set) kept.set(sheetId, (set = new Set()));
    const size = set.size;
    keepCachedResults(
      params.cellValue,
      baseline.sheets[sheetId],
      (r, c) => formulaKey(sheet?.getCellRaw(r, c)),
      set,
    );
    if (set.size !== size) notify();
  });
  const after = commands.onCommandExecuted((command) => {
    if (!SHIFTING.test(command.id)) return;
    const sheetId = (command.params as { subUnitId?: string } | undefined)?.subUnitId;
    if (sheetId && !shifted.has(sheetId)) {
      shifted.add(sheetId);
      kept.delete(sheetId);
      notify();
    }
  });
  return {
    kept,
    shifted,
    count: () => [...kept.values()].reduce((n, s) => n + s.size, 0),
    isKept: (sheetId, row, col) => kept.get(sheetId)?.has(`${row}:${col}`) ?? false,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    dispose: () => {
      before.dispose();
      after.dispose();
      listeners.clear();
    },
  };
}
