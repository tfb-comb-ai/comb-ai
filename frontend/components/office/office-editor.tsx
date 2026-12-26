"use client";









import { DocSelectionManagerService } from "@univerjs/docs";
import {
  CellValueType,
  createUniver,
  LifecycleStages,
  LocaleType,
  mergeLocales,
  UniverInstanceType,
} from "@univerjs/presets";
import { UniverDocsCorePreset } from "@univerjs/preset-docs-core";
import docsEn from "@univerjs/preset-docs-core/locales/en-US";
import docsZh from "@univerjs/preset-docs-core/locales/zh-CN";
import { UniverDocsDrawingPreset } from "@univerjs/preset-docs-drawing";
import docsDrawingEn from "@univerjs/preset-docs-drawing/locales/en-US";
import docsDrawingZh from "@univerjs/preset-docs-drawing/locales/zh-CN";
import { UniverSheetsConditionalFormattingPreset } from "@univerjs/preset-sheets-conditional-formatting";
import cfEn from "@univerjs/preset-sheets-conditional-formatting/locales/en-US";
import cfZh from "@univerjs/preset-sheets-conditional-formatting/locales/zh-CN";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import sheetsEn from "@univerjs/preset-sheets-core/locales/en-US";
import sheetsZh from "@univerjs/preset-sheets-core/locales/zh-CN";
import { UniverSheetsDrawingPreset } from "@univerjs/preset-sheets-drawing";
import { CalculationMode } from "@univerjs/sheets-formula";
import drawingEn from "@univerjs/preset-sheets-drawing/locales/en-US";
import drawingZh from "@univerjs/preset-sheets-drawing/locales/zh-CN";
import "@univerjs/preset-sheets-core/lib/index.css";
import "@univerjs/preset-sheets-conditional-formatting/lib/index.css";
import "@univerjs/preset-sheets-drawing/lib/index.css";
import "@univerjs/preset-docs-core/lib/index.css";
import "@univerjs/preset-docs-drawing/lib/index.css";
import * as echarts from "echarts";
import JSZip from "jszip";
import { useEffect, useImperativeHandle, useRef, useState } from "react";

import type {
  CraftCommand,
  FormulaInfo,
  OfficeEditorHandle,
  OfficeEditorProps,
  OfficeShow,
} from "@/components/office/editor-types";

import { importDocx, importXlsx, saveDocx, saveXlsx, workbookSheetCsv } from "@/lib/office/convert";
import { disposeOutsideReact } from "@/lib/office/dispose-later";
import { splitRange } from "@/lib/office/ai/ops";
import { paragraphAt, paragraphsText, type OfficeSelection } from "@/lib/office/ai/selection";
import { KEPT_RESULTS_NOTICE } from "@/lib/office/formats";
import { externalDataOf, type ExternalData } from "@/lib/office/external-data";
import {
  restoreCachedErrors,
  unsupportedIn,
  type FormulaGuard,
  type FormulaScan,
} from "@/lib/office/formula-guard";
import { openFormulas } from "@/lib/office/formula-open";
import { ALL_IMPLEMENTED_FUNCTIONS_SET } from "@univerjs/engine-formula";
import { docxPrintHtml, sheetPrintHtml } from "@/lib/office/print";
import { cellRect, echartsOption, withoutChartPictures } from "@/lib/office/sheet-charts";
import type { DocxImportResult } from "@/lib/office/vendor/what-iff/docx/docx-import";
import type { DocDocument } from "@/lib/office/vendor/what-iff/docx/univer-doc-types";
import {
  chartDataFor,
  liveSeries,
  type ChartSpec,
} from "@/lib/office/vendor/what-iff/sheets/charts/chart-spec";
import type { UniverWorkbook } from "@/lib/office/vendor/what-iff/xlsx/univer-sheet-types";
import { chartSpecsFromPreserved } from "@/lib/office/vendor/what-iff/xlsx/xlsx-chart-save";
import type { PreservedParts } from "@/lib/office/vendor/what-iff/xlsx/xlsx-preserve";
import { parseThemeColors } from "@/lib/office/vendor/what-iff/xlsx/xlsx-theme";


type Props = OfficeEditorProps & { bytes: Uint8Array };



const QUIET =
  /selection|scroll|zoom|copy|set-active|activate|active-sheet|editor|find|search|focus|refresh-header-footer|replace-snapshot/i;


const RIBBON = "collapsed" as const;

type Api = ReturnType<typeof createUniver>["univerAPI"];
type FBook = NonNullable<ReturnType<Api["getActiveWorkbook"]>>;
const importing = new WeakMap<Uint8Array, ReturnType<typeof importXlsx>>();
const KNOWN = ALL_IMPLEMENTED_FUNCTIONS_SET as ReadonlySet<string>;
type Loaded =
  | {
      format: "xlsx";
      baseline: UniverWorkbook;
      preserved: PreservedParts | null;
      charts: ChartSpec[];
      guard: FormulaGuard;
    }
  | { format: "docx"; imported: DocxImportResult; baseline: string };





export default function OfficeEditor(props: OfficeEditorProps) {
  if (!props.bytes) return <div className="h-full w-full" data-slot="office-editor" />;
  return <SheetOrDocEditor {...props} bytes={props.bytes} />;
}


function cellOf(value: unknown) {
  if (value === null || value === undefined || value === "") return { v: null, f: null, p: null };
  if (typeof value === "number") return { v: value, t: CellValueType.NUMBER, f: null, p: null };
  if (typeof value === "boolean") return { v: value, t: CellValueType.BOOLEAN, f: null, p: null };
  return { v: String(value), t: CellValueType.STRING, f: null, p: null };
}

function SheetOrDocEditor(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);


  const workbook = useRef<FBook | null>(null);
  const injector = useRef<{ get<T>(id: unknown): T } | null>(null);
  const loaded = useRef<Loaded | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [charts, setCharts] = useState<ChartSpec[]>([]);

  useImperativeHandle(props.handle, () => ({
    save: async () => {
      const state = loaded.current;
      const univer = api.current;
      if (!state || !univer) throw new Error("editor not ready");
      if (state.format === "xlsx") {


        const t0 = performance.now();
        const snapshot = univer.getActiveWorkbook()!.save() as unknown as UniverWorkbook;
        const t1 = performance.now();
        const { book: current, restored } = restoreCachedErrors(
          state.baseline,
          snapshot,
          state.guard.shifted,
        );
        const t2 = performance.now();
        const out = await saveXlsx({
          original: latest.current.bytes,
          baseline: state.baseline,
          current,
          preserved: state.preserved,
        });
        timing(
          {
            saveSnapshotMs: Math.round(t1 - t0),
            saveRestoreMs: Math.round(t2 - t1),
            savePatchMs: Math.round(performance.now() - t2),
          },
          "__shuziOfficeSaveTiming",
        );
        if (!restored.length) return out;
        return {
          ...out,
          report: {
            ...out.report,
            warnings: [
              ...out.report.warnings,
              {
                feature: KEPT_RESULTS_NOTICE,
                where: restored.slice(0, 20).join(" "),
                count: restored.length,
              },
            ],
          },
        };
      }
      const current = univer.getActiveDocument()!.save() as unknown as DocDocument;

      if (JSON.stringify(current) === state.baseline)
        return {
          bytes: latest.current.bytes,
          savedAs: "original",
          report: { dropped: [], warnings: [] },
        };
      return saveDocx({ original: latest.current.bytes, current, imported: state.imported });
    },

    run: async (commands: CraftCommand[]) => {
      const univer = api.current;
      if (!univer || loaded.current?.format !== "xlsx") throw new Error("editor not ready");
      for (const { command, params } of commands) {
        if (command !== "range.setValues")
          throw new Error(`Web 版的编辑器不支持这条命令：${command}`);
        const [name, cells] = splitRange(String(params.range ?? ""));
        const book = univer.getActiveWorkbook()!;
        const sheet = name ? book.getSheetByName(name) : book.getActiveSheet();
        if (!sheet) throw new Error(`no such sheet: ${name}`);
        const values = params.values;
        if (!Array.isArray(values)) throw new Error("range.setValues: values 要是二维数组");
        sheet
          .getRange(cells)
          .setValues(values.map((row) => (Array.isArray(row) ? row : [row]).map(cellOf)) as never);
      }

      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    csv: () => {
      const book = api.current?.getActiveWorkbook();
      if (!book) return null;
      return workbookSheetCsv(
        book.save() as unknown as UniverWorkbook,
        book.getActiveSheet().getSheetId(),
      );
    },
    printHtml: (title: string) => {
      const univer = api.current!;
      if (loaded.current?.format === "xlsx") {
        const book = univer.getActiveWorkbook()!;
        const sheet = book.getActiveSheet();
        const range = sheet.getDataRange();
        return sheetPrintHtml(title, sheet.getSheetName(), range.getDisplayValues());
      }
      return docxPrintHtml(title, univer.getActiveDocument()!.save() as unknown as DocDocument);
    },
    selection: (): OfficeSelection | null => {
      const univer = api.current;
      if (!univer) return null;
      if (loaded.current?.format === "xlsx") {
        const sheet = univer.getActiveWorkbook()?.getActiveSheet();
        const range = sheet?.getSelection()?.getActiveRange();
        if (!sheet || !range) return null;

        const { startRow, startColumn, endRow, endColumn } = range.getRange();
        const head = sheet.getRange(
          startRow,
          startColumn,
          Math.min(endRow - startRow + 1, 20),
          Math.min(endColumn - startColumn + 1, 20),
        );
        const text = head
          .getDisplayValues()
          .map((row) => row.filter(Boolean).join(" "))
          .filter(Boolean)
          .join(" / ");
        return { format: "xlsx", sheet: sheet.getSheetName(), range: range.getA1Notation(), text };
      }
      const doc = univer.getActiveDocument()?.save() as unknown as DocDocument | undefined;
      const active = injector.current
        ?.get<DocSelectionManagerService>(DocSelectionManagerService)
        .getActiveTextRange();
      if (!doc || !active) return null;
      const a = paragraphAt(doc, active.startOffset);
      const b = Math.max(a, paragraphAt(doc, Math.max(active.startOffset, active.endOffset - 1)));
      return { format: "docx", paragraph: a, paragraphEnd: b, text: paragraphsText(doc, a, b) };
    },
    show: ({ action, target }: OfficeShow) => {
      const univer = api.current;
      if (!univer) throw new Error("editor not ready");
      if (loaded.current?.format === "xlsx") {
        const [name, cells] = splitRange(target.range ?? "");
        const book = univer.getActiveWorkbook()!;
        const sheet = name ? book.getSheetByName(name) : book.getActiveSheet();
        if (!sheet) throw new Error(`no such sheet: ${name}`);
        book.setActiveSheet(sheet);
        const range = sheet.getRange(cells);
        if (action === "select") range.activate();
        const { startRow, startColumn } = range.getRange();
        (sheet as unknown as { scrollToCell?(r: number, c: number): void }).scrollToCell?.(
          startRow,
          startColumn,
        );
        return;
      }
      const doc = univer.getActiveDocument()?.save() as unknown as DocDocument | undefined;
      const paragraphs = doc?.body?.paragraphs ?? [];
      const n = target.paragraph ?? 0;
      if (!doc || n < 1 || n > paragraphs.length) throw new Error(`no such paragraph: ${n}`);
      const start = n > 1 ? paragraphs[n - 2]!.startIndex + 1 : 0;
      const end = action === "select" ? paragraphs[n - 1]!.startIndex : start;
      injector.current
        ?.get<DocSelectionManagerService>(DocSelectionManagerService)
        .replaceDocRanges([{ startOffset: start, endOffset: end }]);
    },
  }));

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let disposed = false;
    let dispose: (() => void) | null = null;
    const zh = props.locale.startsWith("zh");
    const locale = zh ? LocaleType.ZH_CN : LocaleType.EN_US;
    (async () => {
      try {
        if (props.format === "xlsx") {
          const t0 = performance.now();


          let pending = importing.get(props.bytes);
          if (!pending) {
            pending = importXlsx(props.bytes, props.name, { chartPictures: false });
            importing.set(props.bytes, pending);
          }
          const imported = await pending;
          const tImport = performance.now();
          const stamps: Record<string, number> = {};
          const stamp = (name: string) => (stamps[name] = Math.round(performance.now() - t0));
          if (disposed) return;
          importing.delete(props.bytes);
          const zip = await JSZip.loadAsync(props.bytes);
          const themeXml = await zip.file("xl/theme/theme1.xml")?.async("string");
          const external = await externalDataOf(zip);
          stamp("theme");

          let worker: Worker | null = null;
          try {
            worker = new Worker(new URL("./formula.worker.ts", import.meta.url), {
              type: "module",
            });
          } catch {
            worker = null;
          }
          const { univer, univerAPI } = createUniver({
            locale,
            locales: {
              [locale]: zh
                ? mergeLocales(sheetsZh, cfZh, drawingZh)
                : mergeLocales(sheetsEn, cfEn, drawingEn),
            },
            presets: [
              UniverSheetsCorePreset({
                container,


                ribbonType: RIBBON,


                formula: { initialFormulaComputing: CalculationMode.NO_CALCULATION },
                ...(worker ? { workerURL: worker } : {}),
              }),
              UniverSheetsConditionalFormattingPreset(),
              UniverSheetsDrawingPreset(),
            ],
          });
          stamp("univer");
          const book = withoutChartPictures(imported.workbook);
          const fBook = univerAPI.createWorkbook(book as never);
          workbook.current = fBook as FBook;
          const tCreate = performance.now();
          if (props.readOnly) fBook.setEditable(false);

          const readCharts = () =>
            imported.preserved
              ? chartSpecsFromPreserved(imported.preserved, book, parseThemeColors(themeXml))
              : [];
          const baseline = fBook.save() as unknown as UniverWorkbook;
          const { guard, scan } = openFormulas(univer, fBook.getId(), baseline);
          loaded.current = {
            format: "xlsx",
            baseline,
            preserved: imported.preserved ?? null,
            charts: [],
            guard,
          };
          let cell: FormulaInfo["cell"] = null;
          const report = () =>
            latest.current.onFormulas?.({
              unsupported: scan.unsupported,
              reasons: scan.reasons.slice(0, 8),
              kept: guard.count(),
              external,
              cell,
            });
          const stopGuard = guard.subscribe(report);



          let selectionTimer: ReturnType<typeof setTimeout> | null = null;
          const onSelection = () => {
            selectionTimer = null;
            if (disposed) return;
            const sheet = fBook.getActiveSheet();
            const range = sheet?.getSelection()?.getActiveRange();
            let next: FormulaInfo["cell"] = null;
            if (sheet && range) {
              const { startRow, startColumn } = range.getRange();
              const formula = sheet.getRange(startRow, startColumn).getFormula();
              const ref = sheet.getRange(startRow, startColumn).getA1Notation();
              if (formula) {
                const found = unsupportedIn(formula, KNOWN);
                if (found.length)
                  next = { ref, why: "unsupported", names: found.map((u) => u.name) };
                else if (guard.isKept(sheet.getSheetId(), startRow, startColumn))
                  next = { ref, why: "kept", names: [] };
              }
            }
            if (JSON.stringify(next) !== JSON.stringify(cell)) {
              cell = next;
              report();
            }
          };
          const selection = univerAPI.addEvent(univerAPI.Event.SelectionChanged, () => {
            if (selectionTimer === null) selectionTimer = setTimeout(onSelection, 0);
          });
          report();
          api.current = univerAPI;
          expose(univerAPI);

          timing(
            Object.assign(stamps, {
              importMs: Math.round(tImport - t0),
              createMs: Math.round(tCreate - tImport),
              snapshotMs: Math.round(performance.now() - tCreate),
            }),
          );
          const chartTimer = setTimeout(() => {
            if (disposed || !loaded.current || loaded.current.format !== "xlsx") return;
            const specs = readCharts();
            stamp("charts");
            loaded.current.charts = specs;
            setCharts(specs);
          }, 50);
          const listener = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
            if (event.type === 0 && !QUIET.test(event.id) && !latest.current.readOnly) {
              trace(event.id);
              latest.current.onChange();
            }
          });
          dispose = () => {
            clearTimeout(chartTimer);
            if (selectionTimer !== null) clearTimeout(selectionTimer);
            listener.dispose();
            selection.dispose();
            stopGuard();
            guard.dispose();

            disposeOutsideReact(() => {
              univer.dispose();
              worker?.terminate();
            });
          };
          if (disposed) return dispose();
          await painted(univerAPI, container, SHEET_CANVAS, () => disposed);
          stamp("painted");
          if (disposed) return;
          props.onReady(imported.report);
        } else {
          const imported = await importDocx(props.bytes, props.name);
          if (disposed) return;
          const { univer, univerAPI } = createUniver({
            locale,
            locales: {
              [locale]: zh
                ? mergeLocales(docsZh, docsDrawingZh)
                : mergeLocales(docsEn, docsDrawingEn),
            },
            presets: [
              UniverDocsCorePreset({ container, ribbonType: RIBBON }),
              UniverDocsDrawingPreset(),
            ],
          });
          univer.createUnit(UniverInstanceType.UNIVER_DOC, imported.document as never);
          injector.current = univer.__getInjector() as never;
          if (props.readOnly) void univerAPI.getActiveDocument()?.getPermission().setReadOnly();
          loaded.current = {
            format: "docx",
            imported,
            baseline: JSON.stringify(univerAPI.getActiveDocument()?.save() ?? null),
          };
          api.current = univerAPI;
          expose(univerAPI);
          const listener = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
            if (event.type === 0 && !QUIET.test(event.id) && !latest.current.readOnly) {
              trace(event.id);
              latest.current.onChange();
            }
          });
          dispose = () => {
            listener.dispose();
            disposeOutsideReact(() => univer.dispose());
          };
          if (disposed) return dispose();
          await painted(univerAPI, container, DOC_CANVAS, () => disposed);
          if (disposed) return;
          props.onReady(imported.report);
        }
      } catch (error) {
        if (!disposed) props.onError(error instanceof Error ? error : new Error(String(error)));
      }
    })();
    return () => {
      disposed = true;
      dispose?.();
      api.current = null;
      loaded.current = null;
      workbook.current = null;
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative h-full min-h-0 w-full" data-slot="office-editor">
      <div ref={host} className="absolute inset-0" data-testid="univer-host" />
      {props.format === "xlsx" && charts.length ? (
        <ChartLayer book={workbook} host={host} layer={layer} charts={charts} />
      ) : null}
    </div>
  );
}


function SHEET_CANVAS(container: HTMLElement) {
  return !!container.querySelector('canvas[id^="univer-sheet-main-canvas_"]');
}

function DOC_CANVAS(container: HTMLElement) {
  return [
    ...container.querySelectorAll<HTMLCanvasElement>('canvas[id^="univer-doc-main-canvas"]'),
  ].some((c) => c.height > 200);
}

const PAINT_CAP_MS = 5000;









function painted(
  univerAPI: Api,
  container: HTMLElement,
  drawn: (container: HTMLElement) => boolean,
  gone: () => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    let rendered = false;
    let frame = 0;
    let after = -1;
    const lifecycle = univerAPI.addEvent(univerAPI.Event.LifeCycleChanged, ({ stage }) => {
      if (stage >= LifecycleStages.Rendered) rendered = true;
    });
    const done = () => {
      cancelAnimationFrame(frame);
      clearTimeout(cap);
      lifecycle.dispose();
      resolve();
    };
    const cap = setTimeout(done, PAINT_CAP_MS);
    const check = () => {
      if (gone()) return done();
      if (after < 0 && rendered && drawn(container)) after = 2;
      if (after >= 0 && after-- === 0) return done();
      frame = requestAnimationFrame(check);
    };
    check();
  });
}


function expose(univerAPI: Api) {
  if (process.env.NODE_ENV !== "production")
    (window as unknown as { __shuziOffice?: Api }).__shuziOffice = univerAPI;
}


function timing(marks: Record<string, number>, key = "__shuziOfficeTiming") {
  if (process.env.NODE_ENV !== "production")
    (window as unknown as Record<string, Record<string, number>>)[key] = marks;
}


function trace(id: string) {
  if (process.env.NODE_ENV !== "production")
    ((window as unknown as { __shuziOfficeCommands?: string[] }).__shuziOfficeCommands ??= []).push(
      id,
    );
}

type Rect = { left: number; top: number; width: number; height: number };

const GUTTER = { row: 46, column: 20 };






function ChartLayer({
  book: bookRef,
  host,
  layer,
  charts,
}: {
  book: React.RefObject<FBook | null>;
  host: React.RefObject<HTMLDivElement | null>;
  layer: React.RefObject<HTMLDivElement | null>;
  charts: ChartSpec[];
}) {
  const [rects, setRects] = useState<Record<string, Rect>>({});
  const [clip, setClip] = useState<Rect | null>(null);
  const instances = useRef(new Map<string, echarts.ECharts>());
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const drawn = useRef(new Map<string, string>());

  useEffect(() => {
    let frame = 0;
    let last = "";
    let pause = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);

      if (pause > 0) {
        pause--;
        return;
      }
      const root = host.current;
      const book = bookRef.current;
      const canvas = root?.querySelector<HTMLCanvasElement>(
        'canvas[id^="univer-sheet-main-canvas_"]',
      );
      if (!root || !book || !canvas) return;
      try {
        const sheet = book.getActiveSheet();
        const name = sheet.getSheetName();
        const hostBox = root.getBoundingClientRect();
        const canvasBox = canvas.getBoundingClientRect();
        const zoom = sheet.getZoom() || 1;
        const scroll = sheet.getScrollState();
        const freeze = sheet.getFreeze() as { startRow: number; startColumn: number } | undefined;
        const frozenRow = freeze && freeze.startRow > 0 ? freeze.startRow : 0;
        const frozenCol = freeze && freeze.startColumn > 0 ? freeze.startColumn : 0;

        const origin = sheet.getRange(0, 0).getCellRect();
        const gutter = { x: origin.left || GUTTER.row, y: origin.top || GUTTER.column };
        const view = sheet
          .getRange(scroll.sheetViewStartRow, scroll.sheetViewStartColumn)
          .getCellRect();


        const sx = view.left + scroll.offsetX;
        const sy = view.top + scroll.offsetY;
        const dx = canvasBox.left - hostBox.left + gutter.x;
        const dy = canvasBox.top - hostBox.top + gutter.y;
        const next: Record<string, Rect> = {};
        for (const chart of charts) {
          if (chart.sheet !== name) continue;
          const a = chart.anchor;
          const tl = cellRect(sheet, a.from.row, a.from.col);
          const br = cellRect(sheet, a.to.row, a.to.col);
          const emu = 9525;
          const offX = a.from.col >= frozenCol ? sx : gutter.x;
          const offY = a.from.row >= frozenRow ? sy : gutter.y;
          const x0 = tl.left + a.from.colOff / emu - offX;
          const y0 = tl.top + a.from.rowOff / emu - offY;
          const x1 = br.left + a.to.colOff / emu - offX;
          const y1 = br.top + a.to.rowOff / emu - offY;
          next[chart.id] = {
            left: x0 * zoom,
            top: y0 * zoom,
            width: Math.max(40, (x1 - x0) * zoom),
            height: Math.max(40, (y1 - y0) * zoom),
          };
        }
        const box = {
          left: dx,
          top: dy,
          width: canvasBox.width - gutter.x,
          height: canvasBox.height - gutter.y,
        };
        const key = JSON.stringify([next, box]);
        if (key !== last) {
          last = key;
          setRects(next);
          setClip(box);
        }
      } catch {

        pause = 30;
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [bookRef, host, charts]);


  useEffect(() => {
    const draw = () => {
      const book = bookRef.current;
      if (!book) return;
      const grid = {
        values: (
          sheetName: string,
          range: { startRow: number; startColumn: number; endRow: number; endColumn: number },
        ) => {
          const sheet = book.getSheetByName(sheetName);
          if (!sheet) return [];
          return sheet
            .getRange(
              range.startRow,
              range.startColumn,
              range.endRow - range.startRow + 1,
              range.endColumn - range.startColumn + 1,
            )
            .getRawValues() as (string | number | boolean | null)[][];
        },

        isRowHidden: () => false,
      };
      for (const chart of charts) {
        const node = nodes.current.get(chart.id);
        if (!node) continue;
        let option: ReturnType<typeof echartsOption>;
        try {
          option = echartsOption(chartDataFor(chart, liveSeries(chart, grid as never)));
        } catch {
          continue;
        }
        const key = JSON.stringify(option);
        let instance = instances.current.get(chart.id);
        if (!instance || instance.getDom() !== node) {
          instance?.dispose();
          instance = echarts.init(node);
          instances.current.set(chart.id, instance);
          drawn.current.delete(chart.id);
        }
        if (drawn.current.get(chart.id) !== key) {
          instance.setOption(option as echarts.EChartsOption, true);
          drawn.current.set(chart.id, key);
        }
        instance.resize();
      }
    };
    draw();
    const timer = setInterval(draw, 500);
    return () => clearInterval(timer);
  }, [bookRef, charts, rects]);

  useEffect(
    () => () => {
      for (const instance of instances.current.values()) instance.dispose();
      instances.current.clear();
    },
    [],
  );

  if (!clip) return null;
  return (
    <div
      ref={layer}
      className="pointer-events-none absolute overflow-hidden"
      style={{ left: clip.left, top: clip.top, width: clip.width, height: clip.height }}
      data-slot="office-chart-layer"
    >
      {charts.map((chart) => {
        const rect = rects[chart.id];
        return (
          <div
            key={chart.id}
            ref={(node) => {
              if (node) nodes.current.set(chart.id, node);
              else nodes.current.delete(chart.id);
            }}
            className="pointer-events-auto absolute rounded-sm border bg-white shadow-sm"
            style={
              rect
                ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
                : { display: "none" }
            }
            data-chart={chart.id}
            data-chart-title={chart.title || chart.name}
          />
        );
      })}
    </div>
  );
}
