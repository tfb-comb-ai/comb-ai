





import {
  ICommandService,
  IUniverInstanceService,
  UniverInstanceType,
  type Univer,
} from "@univerjs/core";
import {
  ALL_IMPLEMENTED_FUNCTIONS_SET,
  SetTriggerFormulaCalculationStartMutation,
} from "@univerjs/engine-formula";

import {
  installFormulaGuard,
  scanFormulas,
  type FormulaGuard,
  type FormulaScan,
} from "./formula-guard";
import type { UniverWorkbook } from "./vendor/what-iff/xlsx/univer-sheet-types";

export interface OpenedFormulas {
  guard: FormulaGuard;
  scan: FormulaScan;
}

export function openFormulas(
  univer: Univer,
  unitId: string,
  baseline: UniverWorkbook,
): OpenedFormulas {
  const injector = univer.__getInjector();
  const commands = injector.get(ICommandService);
  const instances = injector.get(IUniverInstanceService);
  const scan = scanFormulas(baseline, ALL_IMPLEMENTED_FUNCTIONS_SET as ReadonlySet<string>);
  const guard = installFormulaGuard(
    commands as never,
    () => instances.getUnit(unitId, UniverInstanceType.UNIVER_SHEET) as never,
    baseline,
  );
  if (!scan.anyCached && scan.uncached.length) {

    const ranges: { unitId: string; sheetId: string; range: Record<string, number> }[] = [];
    const sorted = [...scan.uncached].sort((a, b) =>
      a.sheetId === b.sheetId ? a.col - b.col || a.row - b.row : a.sheetId < b.sheetId ? -1 : 1,
    );
    for (const cell of sorted) {
      const last = ranges.at(-1);
      if (
        last &&
        last.sheetId === cell.sheetId &&
        last.range.startColumn === cell.col &&
        last.range.endRow === cell.row - 1
      )
        last.range.endRow = cell.row;
      else
        ranges.push({
          unitId,
          sheetId: cell.sheetId,
          range: {
            startRow: cell.row,
            endRow: cell.row,
            startColumn: cell.col,
            endColumn: cell.col,
          },
        });
    }
    void commands.executeCommand(
      SetTriggerFormulaCalculationStartMutation.id,
      {
        forceCalculation: false,
        dirtyRanges: ranges,
        dirtyNameMap: {},
        dirtyDefinedNameMap: {},
        dirtyUnitFeatureMap: {},
        dirtyUnitOtherFormulaMap: {},
        clearDependencyTreeCache: {},
      },
      { onlyLocal: true },
    );
  }
  return { guard, scan };
}
