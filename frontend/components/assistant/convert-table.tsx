"use client";










import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ChevronRight, FileSpreadsheet, Loader2, Table2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { batchCodes } from "@/lib/new-code";
import { useAssistantActions } from "@/components/assistant/assistant-context";
import { COLUMN_TYPES } from "@/components/datasets/column-editor";
import { HelpTip } from "@/components/help-tip";
import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { AttachmentRef } from "@/lib/assistant/attachments/refs";
import { codeOfInstance } from "@/lib/assistant/context-label";
import { pinContext } from "@/lib/assistant/context-registry";
import { assistantSessions } from "@/lib/assistant/hooks";
import { t } from "@/lib/assistant/text";
import { useBuilderAccess } from "@/lib/builder-access-hooks";
import { stashSaveMode } from "@/lib/code-apply";
import { useApplyStateIn } from "@/lib/code-change";
import { confirmDialog } from "@/lib/confirm";
import type { DatasetColumn, DatasetSpec, SheetPreview, SpaceSummary } from "@/lib/contracts.gen";
import { useDatasets, usePreviewUpload, useWhoAmI } from "@/lib/hooks";
import { modelApplyText } from "@/lib/model-apply-text";
import {
  canConvertInto,
  convertKey,
  convertSummary,
  headerOf,
  inFlightRows,
  isSheetFile,
  loadConvert,
  nameKey,
  overwriteFit,
  saveConvert,
  sheetAdvice,
  tableAction,
  tablePlan,
  type Advice,
  type ConvertRecord,
  type ConvertStage,
  type ConvertTable,
  type PlannedTable,
} from "@/lib/sheet-convert";
import {
  realDeps,
  retypeTable,
  runTable,
  setColumnType,
  type ConvertDeps,
  type OnStage,
  type TableTask,
} from "@/lib/sheet-convert-run";
import { useSpaceIdentity } from "@/lib/space-hooks";
import { cn } from "@/lib/utils";

type Attachment = { id: string; name: string };
type ColumnType = DatasetColumn["type"];



const cache = new Map<string, ConvertRecord | null>();

const running = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function readRecord(sessionId: string, attachmentId: string): ConvertRecord | null {
  const key = convertKey(sessionId, attachmentId);
  if (!cache.has(key)) cache.set(key, loadConvert(sessionId, attachmentId));
  return cache.get(key) ?? null;
}

function writeRecord(sessionId: string, attachmentId: string, record: ConvertRecord) {
  saveConvert(sessionId, attachmentId, record);
  cache.set(convertKey(sessionId, attachmentId), record);
  emit();
}


function patchTable(
  sessionId: string,
  attachmentId: string,
  sheet: string,
  patch: Partial<ConvertTable>,
) {
  const record = readRecord(sessionId, attachmentId);
  if (!record) return;
  writeRecord(sessionId, attachmentId, {
    ...record,
    tables: record.tables.map((row) => (row.sheet === sheet ? { ...row, ...patch } : row)),
  });
}

const isRunning = (key: string) => {
  const controller = running.get(key);
  return !!controller && !controller.signal.aborted;
};

type Job = { sheet: string; go: (deps: ConvertDeps, onStage: OnStage) => Promise<ConvertTable> };





async function drive(options: {
  sessionId: string;
  attachment: Attachment;
  spaceId: string;
  review: boolean;
  file?: Blob;
  jobs: Job[];
  controller: AbortController;
  onFinish: () => void;
}) {
  const { sessionId, attachment, spaceId, review, file, jobs, controller } = options;
  const key = convertKey(sessionId, attachment.id);
  running.set(key, controller);
  emit();
  const deps = realDeps({
    spaceId,
    review,
    file: file
      ? () => Promise.resolve(file)
      : () => assistantSessions.attachmentRaw(sessionId, attachment.id),
    fileName: attachment.name,
    signal: controller.signal,
  });
  const results: ConvertTable[] = [];
  try {
    for (const job of jobs) {
      if (controller.signal.aborted) break;
      results.push(
        await job.go(deps, (stage: ConvertStage, patch) =>
          patchTable(sessionId, attachment.id, job.sheet, { ...patch, stage }),
        ),
      );
    }
    if (controller.signal.aborted) return;
    await announceConverted(results, deps);
  } finally {
    if (running.get(key) === controller) running.delete(key);
    emit();
    options.onFinish();
  }
}





async function announceConverted(results: ConvertTable[], deps: ConvertDeps) {
  const done = results.filter((row) => row.stage === "done");
  for (const row of done) {

    const table = await deps.findTable(row.code).catch(() => null);
    pinContext({ kind: "table", id: table?.id ?? row.code, label: row.name });
  }
  if (done.length)
    toast.success(t.convertedToast(done.map((row) => row.name).join(", ")), {
      description: t.convertedContext(),
    });
  const failed = results.find((row) => row.stage === "failed");
  if (failed) toast.error(t.convertSomeFailed(), { description: failureText(failed) });
}






export async function convertLocalFile(file: File, request: StartRequest, onFinish: () => void) {
  const deps = realDeps({
    spaceId: request.spaceId,
    review: request.review,
    file: () => Promise.resolve(file),
    fileName: file.name,
  });
  const id = toast.loading(t.convertRunning(), { description: file.name });
  const results: ConvertTable[] = [];
  try {
    for (const task of request.tasks)
      results.push(
        await runTable(task, deps, (stage) =>
          toast.loading(t.convertRunning(), {
            id,
            description: `${task.name} · ${STAGE_LABEL[stage]()}`,
          }),
        ),
      );
  } finally {
    toast.dismiss(id);
    onFinish();
  }
  await announceConverted(results, deps);
}


const confirmReplace = (name: string) =>
  confirmDialog({
    title: t.overwriteTitle(),
    description: t.reimportBody(name),
    confirmLabel: t.overwriteOk(),
    destructive: true,
  });

const resetIds: Partial<ConvertTable> = {
  applyId: undefined,
  requestId: undefined,
  jobId: undefined,
  failure: undefined,
  error: undefined,
};



const TYPE_LABEL: Record<ColumnType, () => string> = {
  string: t.typeString,
  integer: t.typeInteger,
  decimal: t.typeDecimal,
  boolean: t.typeBoolean,
  date: t.typeDate,
  timestamp: t.typeTimestamp,
};

const STAGE_LABEL: Record<ConvertStage, () => string> = {
  created_pending: t.stageWaiting,
  requested: t.stageRequested,
  applying: t.stageApplying,
  importing: t.stageImporting,
  done: t.statusCompleted,
  failed: t.stageFailed,
};

function failureText(row: ConvertTable): string {
  const error = row.error ?? "";
  switch (row.failure) {
    case "blocked":
      return t.failBlocked(error);
    case "apply":
      return t.failApply(error);
    case "returned":
      return error ? t.failReturnedWhy(error) : t.failReturned();
    case "withdrawn":
      return t.failWithdrawn();
    case "import":
      return t.failImport(error);
    case "missing":
      return t.failMissing();
    case "interrupted":
      return t.failInterrupted();
    default:
      return t.failError(error);
  }
}

function adviceText(advice: Advice): string {
  switch (advice.kind) {
    case "empty":
      return t.adviceEmpty();
    case "single_row":
      return t.adviceSingleRow();
    case "header_suspect":
      return t.adviceHeader(advice.params.columns.slice(0, 3).join(", "));
    case "same_columns":
      return t.adviceSame(advice.params.others.join(", "));
    case "mostly_numeric_text":
      return t.adviceNumericText(advice.params.column, advice.params.nonNumeric);
  }
}




export function ConvertTableBars({ items }: { items: AttachmentRef[] }) {
  const { sessionId } = useAssistantActions();
  if (!sessionId) return null;
  const sheets = items.filter((item) => item.id && isSheetFile(item.name));
  if (!sheets.length) return null;
  return (
    <div className="ml-auto flex flex-col items-end gap-1" data-slot="convert-table-bars">
      {sheets.map((item) => (
        <ConvertTableBar
          key={item.id}
          sessionId={sessionId}
          attachment={{ id: item.id!, name: item.name }}
        />
      ))}
    </div>
  );
}

export function ConvertTableBar({
  sessionId,
  attachment,
}: {
  sessionId: string;
  attachment: Attachment;
}) {
  useLocale();
  const key = convertKey(sessionId, attachment.id);
  const record = useSyncExternalStore(
    subscribe,
    () => readRecord(sessionId, attachment.id),
    () => null,
  );
  const busy = useSyncExternalStore(
    subscribe,
    () => isRunning(key),
    () => false,
  );
  const client = useQueryClient();
  const [dialog, setDialog] = useState(false);
  const [retyping, setRetyping] = useState<ConvertTable | null>(null);

  const own = useRef(new Set<AbortController>());
  useEffect(() => {
    const mine = own.current;
    return () => mine.forEach((controller) => controller.abort());
  }, []);

  const start = (spaceId: string, review: boolean, jobs: Job[], file?: Blob) => {
    const controller = new AbortController();
    own.current.add(controller);
    void drive({
      sessionId,
      attachment,
      spaceId,
      review,
      file,
      jobs,
      controller,
      onFinish: () => {
        own.current.delete(controller);
        void client.invalidateQueries({ queryKey: ["datasets"] });
      },
    });
  };



  useEffect(() => {
    const timer = setTimeout(() => {
      const current = readRecord(sessionId, attachment.id);
      if (!current?.spaceId || isRunning(key)) return;
      const pending = current.tables.filter(
        (row) => row.stage !== "done" && row.stage !== "failed",
      );
      if (!pending.length) return;
      start(
        current.spaceId,
        false,
        pending.map((row) => ({ sheet: row.sheet, go: (deps, on) => runTable(row, deps, on) })),
      );
    }, 0);
    return () => clearTimeout(timer);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const continueRow = (row: ConvertTable) => {
    if (!record?.spaceId) return;
    start(record.spaceId, false, [{ sheet: row.sheet, go: (deps, on) => runTable(row, deps, on) }]);
  };
  const reimport = async (row: ConvertTable) => {
    if (!record?.spaceId || !(await confirmReplace(row.name))) return;

    const next: ConvertTable = { ...row, ...resetIds, mode: "overwrite", stage: "created_pending" };
    patchTable(sessionId, attachment.id, row.sheet, next);
    start(record.spaceId, false, [
      { sheet: row.sheet, go: (deps, on) => runTable(next, deps, on) },
    ]);
  };

  const summary = record ? convertSummary(record.tables, busy) : null;
  const fresh = !record || (!record.tables.length && !record.dismissed);

  return (
    <div
      className="text-muted-foreground flex max-w-full items-center justify-end gap-1 text-xs"
      data-slot="convert-table-bar"
      data-state={summary?.kind ?? (fresh ? "fresh" : "dismissed")}
    >
      <FileSpreadsheet className="size-3.5 shrink-0" />
      <span className="max-w-40 truncate" title={attachment.name}>
        {attachment.name}
      </span>
      {summary && record ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              size="xs"
              variant="ghost"
              className={cn("max-w-72", summary.kind === "failed" && "text-destructive")}
              data-slot="convert-table-status"
            >
              {summary.kind === "running" ? <Loader2 className="animate-spin" /> : <Table2 />}
              <span className="truncate">
                {summary.kind === "running"
                  ? t.convertRunning()
                  : summary.kind === "failed"
                    ? t.convertFailedSummary(failureText(summary.first))
                    : summary.kind === "requested"
                      ? t.convertRequested(summary.count)
                      : summary.kind === "paused"
                        ? t.convertPaused()
                        : t.convertDone(summary.count)}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 gap-2 p-2">
            {record.tables.map((row) => (
              <ConvertRow
                key={row.sheet}
                row={row}
                spaceId={record.spaceId!}
                busy={busy}
                onContinue={() => continueRow(row)}
                onReimport={() => void reimport(row)}
                onRetype={() => setRetyping(row)}
                onReconvert={() => setDialog(true)}
              />
            ))}
            <Button
              size="xs"
              variant="ghost"
              className="self-start"
              disabled={busy}
              onClick={() => setDialog(true)}
            >
              {t.convertAgain()}
            </Button>
          </PopoverContent>
        </Popover>
      ) : fresh ? (
        <>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setDialog(true)}
            data-slot="convert-table-open"
          >
            <Table2 />
            {t.convertToTable()}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              writeRecord(sessionId, attachment.id, { spaceId: null, dismissed: true, tables: [] })
            }
          >
            {t.convertOnlyHere()}
          </Button>
          <HelpTip side="top" className="-mx-1">
            {t.convertHint()}
          </HelpTip>
        </>
      ) : (

        <Button size="xs" variant="ghost" onClick={() => setDialog(true)}>
          {t.convertToTable()}
        </Button>
      )}
      {dialog && (
        <ConvertTableDialog
          fileName={attachment.name}
          load={() => assistantSessions.attachmentRaw(sessionId, attachment.id)}
          loadKey={key}
          inFlight={
            record?.spaceId && inFlightRows(record.tables).length
              ? {
                  spaceId: record.spaceId,
                  sheets: new Set(inFlightRows(record.tables).map((row) => row.sheet)),
                }
              : undefined
          }
          onClose={() => setDialog(false)}
          onStart={({ spaceId, review, file, tasks }) => {
            setDialog(false);
            const previous = readRecord(sessionId, attachment.id);
            const sheets = new Set(tasks.map((task) => task.sheet));

            const kept =
              previous?.spaceId === spaceId
                ? previous.tables.filter((row) => !sheets.has(row.sheet))
                : [];
            writeRecord(sessionId, attachment.id, {
              spaceId,
              tables: [...kept, ...tasks.map(({ columns: _columns, ...row }) => row)],
            });
            start(
              spaceId,
              review,
              tasks.map((task) => ({
                sheet: task.sheet,
                go: (deps, on) => runTable(task, deps, on),
              })),
              file,
            );
          }}
        />
      )}
      {retyping && record?.spaceId && (
        <RetypeDialog
          row={retyping}
          spaceId={record.spaceId}
          onClose={() => setRetyping(null)}
          onStart={async (types, review) => {
            const row = retyping;

            if (!(await confirmReplace(row.name))) return;
            setRetyping(null);
            start(record.spaceId!, review, [
              { sheet: row.sheet, go: (deps, on) => retypeTable(row, types, deps, on) },
            ]);
          }}
        />
      )}
    </div>
  );
}


function useOnlineTable(spaceId: string, code: string): DatasetSpec | null {
  const list = useDatasets({ uploadedOnly: true, allSpaces: true });
  return (
    (list.data ?? []).find((d) => d.space_id === spaceId && codeOfInstance(d.id) === code) ?? null
  );
}

function ConvertRow({
  row,
  spaceId,
  busy,
  onContinue,
  onReimport,
  onRetype,
  onReconvert,
}: {
  row: ConvertTable;
  spaceId: string;
  busy: boolean;
  onContinue: () => void;
  onReimport: () => void;
  onRetype: () => void;
  onReconvert: () => void;
}) {
  const online = useOnlineTable(spaceId, row.code);

  const access = useBuilderAccess("table", online?.id ?? "", spaceId);
  const action = tableAction(row, { running: busy, exists: !!online });
  const active = busy && row.stage !== "done" && row.stage !== "failed";
  return (
    <div className="flex flex-col gap-1 rounded-md border p-2" data-slot="convert-table-row">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium" title={row.name}>
          {row.name}
        </span>
        <Badge variant={row.stage === "failed" ? "destructive" : "secondary"} className="shrink-0">
          {active ? <Loader2 className="animate-spin" /> : null}
          {STAGE_LABEL[row.stage]()}
        </Badge>
      </div>
      <div className="text-muted-foreground figure truncate text-[11px]">
        {row.code} · {row.sheet}
      </div>
      {row.stage === "failed" ? (
        <p className="text-destructive text-xs break-words">{failureText(row)}</p>
      ) : null}
      <div className="flex flex-wrap gap-1">
        {online ? (
          <Button size="xs" variant="outline" asChild>
            <Link href={`/admin/datasets/edit?id=${encodeURIComponent(online.id)}`}>
              {t.convertOpen()}
            </Link>
          </Button>
        ) : null}
        {online && !busy && access.can("edit") ? (
          <Button size="xs" variant="outline" onClick={onRetype}>
            {t.convertRetype()}
          </Button>
        ) : null}
        {action === "continue" ? (
          <Button size="xs" onClick={onContinue}>
            {row.stage === "requested" ? t.convertAfterApproval() : t.convertContinue()}
          </Button>
        ) : action === "reimport" ? (
          <Button size="xs" variant="outline" onClick={onReimport}>
            {t.convertReimport()}
          </Button>
        ) : action === "reconvert" ? (
          <Button size="xs" variant="outline" onClick={onReconvert}>
            {t.convertAgain()}
          </Button>
        ) : null}
      </div>
    </div>
  );
}



function ColumnTypes({
  columns,
  types,
  disabled,
  onChange,
}: {
  columns: DatasetColumn[];
  types: Record<string, ColumnType>;
  disabled?: boolean;
  onChange: (column: string, type: ColumnType) => void;
}) {
  return (
    <div className="grid gap-1" data-slot="convert-columns">
      {columns.map((column) => (
        <div key={column.column} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs" title={headerOf(column)}>
            {headerOf(column)}
          </span>
          <Select
            value={types[column.column] ?? column.type}
            disabled={disabled}
            onValueChange={(value) => onChange(column.column, value as ColumnType)}
          >
            <SelectTrigger size="sm" className="h-7 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COLUMN_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {TYPE_LABEL[type]()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
    </div>
  );
}

function RetypeDialog({
  row,
  spaceId,
  onClose,
  onStart,
}: {
  row: ConvertTable;
  spaceId: string;
  onClose: () => void;
  onStart: (types: Record<string, ColumnType>, review: boolean) => void;
}) {
  useLocale();
  const online = useOnlineTable(spaceId, row.code);
  const apply = useApplyStateIn(spaceId);
  const inDraft = apply.loaded && stashSaveMode(apply.state, "table", row.code) === "draft";
  const [types, setTypes] = useState<Record<string, ColumnType>>({});
  const columns = online?.columns ?? [];
  const changed = Object.fromEntries(
    Object.entries(types).filter(([column, type]) =>
      columns.some((c) => c.column === column && c.type !== type),
    ),
  );
  const ready = !!online && apply.loaded && !inDraft && Object.keys(changed).length > 0;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-slot="convert-retype-dialog">
        <DialogHeader>
          <DialogTitle>{t.retypeTitle(row.name)}</DialogTitle>
          <DialogDescription>{t.retypeDescription()}</DialogDescription>
        </DialogHeader>
        {inDraft ? (
          <Alert>
            <AlertDescription>{t.retypeInDraft()}</AlertDescription>
          </Alert>
        ) : null}
        {online ? (
          <div className="max-h-[50vh] overflow-y-auto pr-1">
            <ColumnTypes
              columns={columns}
              types={types}
              disabled={inDraft}
              onChange={(column, type) => setTypes((prev) => ({ ...prev, [column]: type }))}
            />
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">{t.failMissing()}</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {translate("common:cancel")}
          </Button>
          <Button disabled={!ready} onClick={() => onStart(changed, apply.state.review)}>
            {apply.state.review ? modelApplyText.submitRequest() : t.retypeApply()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}



export type StartRequest = { spaceId: string; review: boolean; file: Blob; tasks: TableTask[] };


export function SpaceOption({ space, local }: { space: SpaceSummary; local?: boolean }) {
  const apply = useApplyStateIn(space.id);
  const draft = apply.loaded && stashSaveMode(apply.state, "table", "") === "draft";

  const review = !!local && apply.loaded && apply.state.review;
  return (
    <SelectItem
      value={space.id}
      disabled={draft || review}
      title={draft ? t.convertSpaceDraft() : review ? t.convertSpaceReviewLocal() : undefined}
    >
      {space.name}
    </SelectItem>
  );
}

export function ConvertTableDialog({
  fileName,
  load,
  loadKey,
  local,
  inFlight,
  onClose,
  onStart,
}: {
  fileName: string;

  load: () => Promise<Blob>;

  loadKey: string;

  local?: boolean;




  inFlight?: { spaceId: string; sheets: ReadonlySet<string> };
  onClose: () => void;
  onStart: (request: StartRequest) => void;
}) {
  useLocale();
  const who = useWhoAmI();
  const { me } = useSpaceIdentity();
  const { spaces } = useSpace();
  const admin = who.data?.role === "admin";
  const eligible = useMemo(() => spaces.filter((s) => canConvertInto(s, admin)), [spaces, admin]);
  const [picked, setPicked] = useState<string | null>(null);
  const space = inFlight
    ? eligible.find((s) => s.id === inFlight.spaceId)
    : (eligible.find((s) => s.id === picked) ??
      eligible.find((s) => s.kind === "personal" && s.owner_id === me.data?.actor_id) ??
      eligible[0]);
  const apply = useApplyStateIn(space?.id);
  const draftOnly = apply.loaded && stashSaveMode(apply.state, "table", "") === "draft";
  const reviewLocal = !!local && apply.loaded && apply.state.review;


  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    let live = true;
    loadRef
      .current()
      .then((blob) => live && setFile(new File([blob], fileName, { type: blob.type })))
      .catch(
        (error) => live && setFileError(error instanceof Error ? error.message : String(error)),
      );
    return () => {
      live = false;
    };
  }, [loadKey, fileName]);


  const preview = usePreviewUpload();
  const runPreview = preview.mutate;
  useEffect(() => {
    if (file && space?.id) runPreview({ file, spaceId: space.id });
  }, [file, space?.id, runPreview]);
  const sheets: SheetPreview[] = useMemo(() => preview.data?.sheets ?? [], [preview.data]);


  const uploaded = useDatasets({ uploadedOnly: true, allSpaces: true });
  const plan = useMemo(() => {
    if (!sheets.length || !space) return [];
    const names = new Map(
      (uploaded.data ?? []).filter((d) => d.space_id === space.id).map((d) => [nameKey(d.name), d]),
    );
    return tablePlan(fileName, sheets, names);
  }, [sheets, space, uploaded.data, fileName]);
  const advice = useMemo(() => sheetAdvice(sheets), [sheets]);

  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const [overwrite, setOverwrite] = useState<Record<string, boolean>>({});
  const [types, setTypes] = useState<Record<string, Record<string, ColumnType>>>({});
  const choiceKey = (sheet: string) => `${space?.id}\u0000${sheet}`;
  const busy = (sheet: string) => !!inFlight?.sheets.has(sheet);
  const isChecked = (row: PlannedTable) =>
    !busy(row.sheet) && (checked[row.sheet] ?? row.defaultChecked);
  const sheetOf = (name: string) => sheets.find((s) => s.name === name)!;
  const overwriting = (row: PlannedTable) =>
    !!row.existing &&
    !!overwrite[choiceKey(row.sheet)] &&
    overwriteFit(sheetOf(row.sheet), row.existing).ok;
  const selected = plan.filter(isChecked);


  const listError = uploaded.error;
  const [starting, setStarting] = useState(false);
  const canConfirm =
    !!space &&
    apply.loaded &&
    !draftOnly &&
    !reviewLocal &&
    !!file &&
    !preview.isPending &&
    !starting &&
    uploaded.isSuccess &&
    selected.length > 0;

  const confirm = async () => {
    if (!canConfirm || !file || !space) return;
    const replaced = selected.filter(overwriting);
    if (
      replaced.length &&
      !(await confirmDialog({
        title: t.overwriteTitle(),
        description: t.overwriteBody(replaced.map((row) => row.existing!.name).join(", ")),
        confirmLabel: t.overwriteOk(),
        destructive: true,
      }))
    )
      return;
    const fresh = selected.filter((row) => !overwriting(row));
    const codes = new Map<string, string>();
    setStarting(true);
    try {
      const names = fresh.map((row) => row.name);
      if (names.length)
        (await batchCodes("table", names, space.id)).forEach((code, i) =>
          codes.set(fresh[i]!.sheet, code),
        );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      return;
    } finally {
      setStarting(false);
    }
    const tasks: TableTask[] = selected.map((row) => {
      if (overwriting(row))
        return {
          sheet: row.sheet,
          code: codeOfInstance(row.existing!.id),
          name: row.existing!.name,
          mode: "overwrite",
          stage: "created_pending",
        };
      const changed = types[row.sheet] ?? {};
      return {
        sheet: row.sheet,
        code: codes.get(row.sheet)!,
        name: row.name,
        mode: "new",
        stage: "created_pending",
        columns: (sheetOf(row.sheet).columns ?? []).map((c) =>
          changed[c.column] ? setColumnType(c, changed[c.column]!) : c,
        ),
      };
    });
    onStart({ spaceId: space.id, review: apply.state.review, file, tasks });
  };

  const single = sheets.length === 1;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-xl"
        data-slot="convert-table-dialog"
        data-dialog="convert-table"
      >
        <DialogHeader>
          <DialogTitle>{t.convertToTable()}</DialogTitle>
          <DialogDescription>{t.convertDialogDescription(fileName)}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-1.5">
          <Label>{t.convertSpace()}</Label>
          {eligible.length ? (
            <Select value={space?.id ?? ""} onValueChange={setPicked} disabled={!!inFlight}>
              <SelectTrigger className="w-full" data-slot="convert-space">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {eligible.map((s) => (
                  <SpaceOption key={s.id} space={s} local={local} />
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-muted-foreground text-xs">{t.convertNoSpace()}</p>
          )}
          {inFlight ? (
            <p className="text-muted-foreground text-xs">{t.convertSpaceLocked()}</p>
          ) : null}
          {draftOnly ? (
            <p className="text-destructive text-xs">{t.convertSpaceDraft()}</p>
          ) : reviewLocal ? (
            <p className="text-destructive text-xs">{t.convertSpaceReviewLocal()}</p>
          ) : apply.loaded && apply.state.review ? (
            <p className="text-muted-foreground text-xs">{t.convertSpaceReview()}</p>
          ) : null}
        </div>

        <div className="-mx-1 max-h-[50vh] min-h-24 overflow-y-auto px-1">
          {fileError ? (
            <p className="text-destructive text-xs">{t.convertReadFailed(fileError)}</p>
          ) : listError ? (
            <p className="text-destructive text-xs">
              {t.convertListFailed(listError instanceof Error ? listError.message : "")}
            </p>
          ) : preview.isError ? (
            <p className="text-destructive text-xs">
              {t.convertReadFailed(preview.error instanceof Error ? preview.error.message : "")}
            </p>
          ) : !plan.length ? (
            <p className="text-muted-foreground flex items-center gap-2 text-xs">
              <Loader2 className="size-3.5 animate-spin" />
              {t.convertReading()}
            </p>
          ) : (
            <div className="grid gap-2">
              {!single ? (
                <p className="text-muted-foreground text-xs">{t.convertSheets(sheets.length)}</p>
              ) : null}
              {plan.map((row) => (
                <SheetRow
                  key={row.sheet}
                  row={row}
                  sheet={sheetOf(row.sheet)}
                  advice={advice[row.sheet] ?? []}
                  spaceId={space!.id}
                  single={single}
                  busy={busy(row.sheet)}
                  checked={isChecked(row)}
                  overwrite={overwriting(row)}
                  types={types[row.sheet] ?? {}}
                  onCheck={(value) => setChecked((prev) => ({ ...prev, [row.sheet]: value }))}
                  onOverwrite={(value) =>
                    setOverwrite((prev) => ({ ...prev, [choiceKey(row.sheet)]: value }))
                  }
                  onType={(column, type) =>
                    setTypes((prev) => ({
                      ...prev,
                      [row.sheet]: { ...prev[row.sheet], [column]: type },
                    }))
                  }
                />
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {translate("common:cancel")}
          </Button>
          <Button
            disabled={!canConfirm}
            onClick={() => void confirm()}
            data-slot="convert-table-confirm"
          >
            {t.convertConfirm(selected.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SheetRow({
  row,
  sheet,
  advice,
  spaceId,
  single,
  busy,
  checked,
  overwrite,
  types,
  onCheck,
  onOverwrite,
  onType,
}: {
  row: PlannedTable;
  sheet: SheetPreview;
  advice: Advice[];
  spaceId: string;
  single: boolean;

  busy: boolean;
  checked: boolean;
  overwrite: boolean;
  types: Record<string, ColumnType>;
  onCheck: (value: boolean) => void;
  onOverwrite: (value: boolean) => void;
  onType: (column: string, type: ColumnType) => void;
}) {
  const existing = row.existing;

  const access = useBuilderAccess("table", existing?.id ?? "", spaceId);
  const fit = existing ? overwriteFit(sheet, existing) : null;
  const canEdit = !!existing && !access.pending && access.can("edit");
  const columns = sheet.columns ?? [];
  const id = `convert-${row.sheet}`;

  const showCheck = !single || !row.defaultChecked;
  return (
    <div
      className={cn("grid gap-1.5 rounded-md border p-2.5", !checked && "opacity-60")}
      data-slot="convert-sheet"
      data-sheet={row.sheet}
    >
      <div className="flex items-start gap-2">
        {showCheck ? (
          <Checkbox
            id={id}
            className="mt-0.5"
            disabled={busy}
            checked={checked}
            onCheckedChange={(value) => onCheck(value === true)}
          />
        ) : null}
        <label htmlFor={showCheck ? id : undefined} className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium">{overwrite ? existing!.name : row.name}</span>
          <span className="text-muted-foreground figure truncate text-[11px]">
            {overwrite ? `${codeOfInstance(existing!.id)} · ` : ""}
            {single ? "" : `${row.sheet} · `}
            {t.convertSheetSize(sheet.row_count, columns.length)}
          </span>
        </label>
      </div>

      {busy ? <p className="text-muted-foreground text-xs">{t.convertSheetBusy()}</p> : null}
      {advice.length ? (
        <ul className="grid gap-0.5 text-xs text-amber-700 dark:text-amber-400">
          {advice.map((item, index) => (
            <li key={index}>{adviceText(item)}</li>
          ))}
        </ul>
      ) : null}

      {existing && fit ? (
        <div className="bg-muted/50 grid gap-1.5 rounded-md p-2 text-xs">
          <span>{t.convertSameName(existing.name)}</span>
          <RadioGroup
            className="gap-1.5"
            value={overwrite ? "overwrite" : "new"}
            onValueChange={(value) => onOverwrite(value === "overwrite")}
          >
            <Label className="text-xs font-normal">
              <RadioGroupItem value="overwrite" disabled={!fit.ok || !canEdit} />
              {t.convertOverwrite()}
            </Label>
            <Label className="text-xs font-normal">
              <RadioGroupItem value="new" />
              {t.convertCreateAnother(row.name)}
            </Label>
          </RadioGroup>
          {!fit.ok ? (
            <span className="text-destructive">{t.convertMissing(fit.missing.join(", "))}</span>
          ) : !access.pending && !canEdit ? (
            <span className="text-muted-foreground">{t.convertNoEdit()}</span>
          ) : overwrite && fit.extra.length ? (
            <span className="text-muted-foreground">{t.convertExtra(fit.extra.join(", "))}</span>
          ) : null}
        </div>
      ) : null}

      {columns.length ? (
        <Collapsible>
          <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group flex items-center gap-1 text-xs">
            <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />
            {t.convertColumns(columns.length)}
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-1.5 pl-4">

            <ColumnTypes columns={columns} types={types} disabled={overwrite} onChange={onType} />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}
