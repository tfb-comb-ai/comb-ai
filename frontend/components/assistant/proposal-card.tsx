"use client";

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { CARD, CARD_QUIET, CARD_WAITING } from "@/components/assistant/card-shell";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";

import { useAssistantActions, useAssistantIndex } from "@/components/assistant/assistant-context";
import { PreviewBuildLine } from "@/components/assistant/preview-build-line";
import { UnclearNotice } from "@/components/assistant/unclear-notice";
import { ApplyDialog } from "@/components/code/apply-dialog";
import { ApplyProgress } from "@/components/code/apply-progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { api } from "@/lib/api";
import {
  appliedNote,
  applyProposal,
  isCreate,
  isLiveItem,
  liveMode,
  prepareAsync,
  QUEUED_NOTE,
  REQUESTED_NOTE,
  isEdit,
  isSource,
  makesNew,
  readOne,
  refOf,
  undoApplied,
  viaAssistant,
  type CreateChange,
  type EditChange,
  type ProposedEdit,
  type SourceChange,
  type UndoEntry,
  type UndoMap,
} from "@/lib/assistant/apply-proposal";
import {
  autoExempt,
  hasBase,
  proposalReadiness,
  shouldAutoApply,
  useAutoApply,
  type Preview,
} from "@/lib/assistant/auto-apply";
import { compileContext } from "@/lib/assistant/compile-context";
import { compileSource, pendingBefore, type Compiled } from "@/lib/assistant/compile-source";
import { applyOps, sameJson } from "@/lib/assistant/edit-ops";
import { t } from "@/lib/assistant/edit-text";
import { useDatasetExec } from "@/lib/dataset-exec";
import {
  cardPhase,
  createView,
  editorHref,
  itemPhrase,
  kindLabel,
  opText,
  opViews,
  proposalKey,
  proposalOf,
  docText,
  wholeDiff,
  withOverrides,
  type OpView,
  type WholeDiff,
} from "@/lib/assistant/proposal-view";
import { receiptText, type Receipt, type ReceiptItem } from "@/lib/assistant/receipt";
import type { UiPart } from "@/lib/assistant/tool-groups";
import { dropUndo, loadUndo, saveUndo } from "@/lib/assistant/undo-store";
import { getApply } from "@/lib/code-apply";
import {
  baseOf,
  draftPath,
  fetchResource,
  fetchResourceAt,
  reportId,
  useApplyStateIn,
  type CodeResourceKind,
} from "@/lib/code-change";
import { definitionYaml, textsDiff } from "@/lib/code-diff";
import { t as diffText } from "@/lib/code-diff-text";
import type { CodeApplyItem, CodeApplyRecord, CodeDraft } from "@/lib/contracts.gen";
import { useChatOptions } from "@/lib/assistant/options";
import { useSpaceIdentity } from "@/lib/space-hooks";


const CodeDiff = dynamic(() => import("@/components/code/code-editor").then((m) => m.CodeDiff), {
  ssr: false,
});

const VERBS: Record<OpView["verb"], () => string> = {
  add: () => t.opAdd(),
  replace: () => t.opReplace(),
  remove: () => t.opRemove(),
  replace_text: () => t.opReplaceText(),
};





type Current = { definition: unknown; fresh: boolean };
const currentQuery = (
  spaceId: string | null | undefined,
  proposalId: string,
  edit: ProposedEdit,
  enabled: boolean,

  live: boolean,
) => ({


  queryKey: ["assistant", "proposal-before", spaceId, proposalId, edit.kind, edit.code, live],

  enabled: enabled && !!spaceId && hasBase(edit),
  staleTime: 5_000,
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Current> => {
    if (!hasBase(edit)) return { definition: undefined, fresh: true };
    const draft = live ? null : await api.get<CodeDraft | null>(draftPath(spaceId!), signal);
    const doc = await readOne(spaceId!, draft?.id ?? null, edit.kind, edit.code, signal);
    return {
      definition: doc?.definition ?? undefined,
      fresh: !!doc && sameJson(baseOf(doc), (edit as { base: Record<string, string> }).base),
    };
  },
});


const shift = (overrides: Record<string, string>, editIndex: number) =>
  Object.fromEntries(
    Object.entries(overrides)
      .filter(([k]) => k.startsWith(`${editIndex}:`))
      .map(([k, v]) => [`0:${k.split(":")[1]}`, v]),
  );

type Undo = { busy: boolean; note?: string; run: () => void; disabledReason?: string };

function Snippet({ label, text, tone }: { label: string; text: string; tone: "before" | "after" }) {
  return (
    <div className="flex items-start gap-2">
      <span className="text-muted-foreground w-8 shrink-0 pt-0.5 text-xs">{label}</span>
      <pre
        className={`max-h-48 min-w-0 flex-1 overflow-auto rounded px-2 py-1 font-mono text-xs whitespace-pre-wrap ${
          tone === "before" ? "bg-destructive/10" : "bg-success/10"
        }`}
      >
        {text}
      </pre>
    </div>
  );
}






function AppliedChanges({
  spaceId,
  edit,
  entry,
  textOf,
  path = "definition.yaml",
}: {
  spaceId: string | null | undefined;
  edit: { kind: EditChange["kind"]; code: string };
  entry: UndoEntry | undefined;

  textOf?: (definition: unknown) => string;

  path?: string;
}) {
  const asText = textOf ?? definitionYaml;
  const [open, setOpen] = useState(false);
  const diff = useQuery({
    queryKey: ["assistant", "applied-changes", spaceId, edit.kind, edit.code],
    enabled: open && !!spaceId,
    staleTime: 0,
    queryFn: async (): Promise<{ whole: WholeDiff; fallback: boolean } | null> => {
      if (entry && "applyId" in entry) {

        const record = await getApply(spaceId!, entry.applyId);
        const sha = record.candidate_commit;
        if (!sha) return null;
        const kind = edit.kind as CodeResourceKind;
        const [before, after] = await Promise.all([
          fetchResourceAt(spaceId!, kind, edit.code, sha, true),
          fetchResourceAt(spaceId!, kind, edit.code, sha, false),
        ]);
        return {
          whole: textsDiff(asText(before?.definition), asText(after?.definition)),
          fallback: false,
        };
      }
      const draft = await api.get<CodeDraft | null>(draftPath(spaceId!));
      const doc = await readOne(spaceId!, draft?.id ?? null, edit.kind, edit.code);
      if (!doc) return null;
      if (entry && "ops" in entry && sameJson(baseOf(doc), entry.files)) {
        const before = applyOps(doc.definition, entry.ops);
        if (before.ok) {
          return {
            whole: textsDiff(asText(before.value), asText(doc.definition)),
            fallback: false,
          };
        }
      }
      const live = await readOne(spaceId!, null, edit.kind, edit.code);
      return { whole: textsDiff(asText(live?.definition), asText(doc.definition)), fallback: true };
    },
  });
  return (
    <div className="space-y-1" data-slot="proposal-applied-changes">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-xs"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? diffText.hideChanges() : diffText.viewChanges()}
      </Button>
      {open ? (
        diff.isPending ? (
          <p className="text-muted-foreground text-xs">{diffText.changesLoading()}</p>
        ) : diff.data ? (
          <div className="space-y-1">
            {diff.data.fallback ? (
              <p className="text-warning-foreground text-xs" data-slot="proposal-diff-fallback">
                {diffText.changesFallback()}
              </p>
            ) : null}
            <div className="overflow-hidden rounded-md border">
              <CodeDiff
                path={path}
                original={diff.data.whole.original}
                modified={diff.data.whole.modified}
                label={`${edit.kind}/${edit.code}`}
                maxHeight="360px"
              />
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">{diffText.changesUnavailable()}</p>
        )
      ) : null}
    </div>
  );
}

function ChangeBlock({
  edit,
  current,
  phase,
  item,
  undo,
  editIndex,
  overrides,
  onOverride,
  spaceId,
  entry,
  canRun = false,
  onRepair,
}: {
  edit: EditChange;

  current: Current | undefined;
  phase: ReturnType<typeof cardPhase>;
  item: ReceiptItem | undefined;

  editIndex: number;
  overrides: Record<string, string>;
  onOverride: (opIndex: number, text: string | null) => void;

  undo?: Undo;

  spaceId?: string | null;
  entry?: UndoEntry;

  canRun?: boolean;
  onRepair?: (message: string) => boolean;
}) {


  const fromReceipt = Object.fromEntries(
    edit.ops.flatMap((op, i) => {
      const found = item?.edited?.find((e) => e.path === op.path);
      return found ? [[`0:${i}`, found.value]] : [];
    }),
  );
  const shown = withOverrides(
    [edit],
    phase === "pending" ? shift(overrides, editIndex) : fromReceipt,
  ).edits[0];
  const views = opViews(phase === "pending" ? current?.definition : undefined, shown.ops);
  const [editing, setEditing] = useState<number | null>(null);
  const done = item && (item.status === "applied" || item.status === "already");

  const opsKey = JSON.stringify(shown.ops);
  const whole = useMemo(
    () =>
      phase === "pending"
        ? wholeDiff(current?.definition, shown.ops, edit.kind === "doc" ? docText : undefined)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phase, current?.definition, opsKey],
  );
  const [view, setView] = useState<"whole" | "ops">("whole");
  const showWhole = !!whole && view === "whole";
  return (
    <div
      className="bg-foreground/[0.025] ring-foreground/[0.05] space-y-2 rounded-[10px] p-2.5 ring-[0.5px]"
      data-slot="proposal-edit"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{kindLabel(edit.kind)}</Badge>
        <span className="font-mono text-sm">{edit.code}</span>
        {item ? (
          <span
            className={`ml-auto text-xs ${done ? "text-success" : "text-warning-foreground"}`}
            data-status={item.status}
          >
            {itemPhrase(item)}
          </span>
        ) : null}
      </div>
      {phase === "pending" && current && !current.fresh ? (
        <p className="text-warning-foreground text-xs" data-slot="proposal-stale">
          {t.staleWarning()}
        </p>
      ) : null}
      {whole ? (
        <div
          role="group"
          className="flex items-center gap-1 text-xs"
          data-slot="proposal-view-toggle"
        >
          {(["whole", "ops"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              data-mode={mode}
              onClick={() => setView(mode)}
              className={`rounded-md border px-2 py-0.5 ${
                view === mode ? "bg-primary text-primary-foreground" : "hover:bg-muted"
              }`}
            >
              {mode === "whole" ? diffText.viewWhole() : diffText.viewOps()}
            </button>
          ))}
          {showWhole ? (
            <span className="text-muted-foreground" data-slot="proposal-diff-count">
              {whole.chunks ? diffText.diffCount(whole.chunks) : diffText.diffSame()}
            </span>
          ) : null}
        </div>
      ) : null}
      {showWhole && whole ? (
        <div className="space-y-1" data-slot="proposal-whole-diff">
          <p className="text-muted-foreground text-xs">{diffText.wholeHint()}</p>
          <div className="overflow-hidden rounded-md border">
            <CodeDiff
              path="definition.yaml"
              original={whole.original}
              modified={whole.modified}
              label={`${edit.kind}/${edit.code}`}
              maxHeight="360px"
            />
          </div>
        </div>
      ) : null}
      {done && item?.status === "applied" ? (
        <AppliedChanges
          spaceId={spaceId}
          edit={edit}
          entry={entry}
          {...(edit.kind === "doc" ? { path: edit.code, textOf: docText } : {})}
        />
      ) : null}
      <ul className={`space-y-2 ${showWhole ? "hidden" : ""}`}>
        {views.map((view, index) => (
          <li key={index} className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge variant="outline">{VERBS[view.verb]()}</Badge>
              <code className="min-w-0 text-xs break-all">{view.path}</code>
            </div>
            {view.fuzzy ? <p className="text-muted-foreground text-xs">{t.fuzzyHint()}</p> : null}
            {view.before !== undefined ? (
              <Snippet label={t.opBefore()} text={view.before} tone="before" />
            ) : null}
            {editing === index ? (
              <div className="flex items-start gap-2">
                <span className="text-muted-foreground w-8 shrink-0 pt-0.5 text-xs">
                  {t.opAfter()}
                </span>
                <Textarea
                  className="min-h-16 flex-1 font-mono text-xs"
                  value={overrides[`${editIndex}:${index}`] ?? opText(edit.ops[index]) ?? ""}
                  onChange={(event) => onOverride(index, event.currentTarget.value)}
                  data-slot="proposal-edit-input"
                />
              </div>
            ) : view.after !== undefined ? (
              <Snippet label={t.opAfter()} text={view.after} tone="after" />
            ) : null}
            {phase === "pending" && opText(edit.ops[index]) !== null ? (
              <div className="flex items-center gap-2 pl-10">
                {overrides[`${editIndex}:${index}`] !== undefined ? (
                  <>
                    <Badge variant="secondary">{t.editedBadge()}</Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      onClick={() => {
                        onOverride(index, null);
                        setEditing(null);
                      }}
                    >
                      {t.resetEdit()}
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  data-slot="proposal-edit-toggle"
                  onClick={() => setEditing(editing === index ? null : index)}
                >
                  {t.editOp()}
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {item?.errors?.length ? (
        <div className="space-y-1 text-xs" data-slot="proposal-errors">
          <p className="text-destructive">{t.errorsBlock(item.errors.length)}</p>
          <ul className="text-muted-foreground list-disc pl-5">
            {item.errors.map((error, index) => (
              <li key={index}>
                {error.path}：{error.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {item?.warnings ? (
        <p className="text-muted-foreground text-xs">{t.warningsCount(item.warnings)}</p>
      ) : null}
      {item?.status === "applied" && edit.kind === "dataset" && spaceId ? (
        <PreviewBuildLine
          spaceId={spaceId}
          dataset={edit.code}
          canRun={canRun}
          onRepair={onRepair}
        />
      ) : null}
      {done || undo ? (
        <div className="flex flex-wrap items-center gap-3">
          {done ? (
            <Link
              className="text-primary text-xs hover:underline"
              href={editorHref(edit.kind, edit.code)}
            >
              {t.openInEditor()}
            </Link>
          ) : null}
          {undo ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={undo.busy}
              onClick={undo.run}
              data-slot="proposal-undo"
            >
              {undo.busy ? t.undoing() : t.undo()}
            </Button>
          ) : null}
        </div>
      ) : null}
      {undo?.note ? (
        <p className="text-warning-foreground text-xs" data-slot="proposal-undo-note">
          {undo.note}
        </p>
      ) : null}
    </div>
  );
}


function CreateBlock({
  edit,
  item,
  undo,
  spaceId,
  canRun = false,
  onRepair,
}: {
  edit: CreateChange;
  item: ReceiptItem | undefined;
  undo?: Undo;
  spaceId?: string | null;
  canRun?: boolean;
  onRepair?: (message: string) => boolean;
}) {
  const view = createView(edit.create);
  const done = item && (item.status === "applied" || item.status === "already");
  return (
    <div
      className="bg-foreground/[0.025] ring-foreground/[0.05] space-y-2 rounded-[10px] p-2.5 ring-[0.5px]"
      data-slot="proposal-edit"
      data-create="true"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{t.createBadge(kindLabel(edit.kind))}</Badge>
        <span className="font-mono text-sm">{edit.code}</span>
        {view.name ? <span className="text-sm">{view.name}</span> : null}
        {item ? (
          <span
            className={`ml-auto text-xs ${done ? "text-success" : "text-warning-foreground"}`}
            data-status={item.status}
          >
            {itemPhrase(item)}
          </span>
        ) : null}
      </div>
      {view.summary.length ? (
        <ul
          className="text-muted-foreground list-disc pl-5 text-xs"
          data-slot="proposal-create-summary"
        >
          {view.summary.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
      <div className="space-y-1">
        <p className="text-muted-foreground text-xs">{t.createFullDefinition()}</p>
        <pre
          className="bg-success/10 max-h-64 overflow-auto rounded px-2 py-1 font-mono text-xs whitespace-pre-wrap"
          data-slot="proposal-create-json"
        >
          {view.json}
        </pre>
      </div>
      {item?.errors?.length ? (
        <div className="space-y-1 text-xs" data-slot="proposal-errors">
          <p className="text-destructive">{t.errorsBlock(item.errors.length)}</p>
          <ul className="text-muted-foreground list-disc pl-5">
            {item.errors.map((error, index) => (
              <li key={index}>
                {error.path}：{error.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {item?.warnings ? (
        <p className="text-muted-foreground text-xs">{t.warningsCount(item.warnings)}</p>
      ) : null}
      {item?.status === "applied" && edit.kind === "dataset" && spaceId ? (
        <PreviewBuildLine
          spaceId={spaceId}
          dataset={edit.code}
          canRun={canRun}
          onRepair={onRepair}
        />
      ) : null}
      {done || undo ? (
        <div className="flex flex-wrap items-center gap-3">
          {done ? (
            <Link
              className="text-primary text-xs hover:underline"
              href={editorHref(edit.kind, edit.code)}
            >
              {t.openInEditor()}
            </Link>
          ) : null}
          {undo ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={undo.busy}
              onClick={undo.run}
              data-slot="proposal-undo"
            >
              {undo.busy ? t.undoing() : t.undoCreated()}
            </Button>
          ) : null}
        </div>
      ) : null}
      {undo?.note ? (
        <p className="text-warning-foreground text-xs" data-slot="proposal-undo-note">
          {undo.note}
        </p>
      ) : null}
    </div>
  );
}







function SourceBlock({
  edit,
  item,
  undo,
  preview,
  previewError,
  phase,
  spaceId,
  entry,
}: {
  edit: SourceChange;
  item: ReceiptItem | undefined;
  undo?: Undo;
  preview: Compiled | undefined;
  previewError: unknown;
  phase: ReturnType<typeof cardPhase>;
  spaceId: string | null | undefined;
  entry?: UndoEntry;
}) {
  const done = item && (item.status === "applied" || item.status === "already");
  const fresh = makesNew(edit);
  const [fileId, setFileId] = useState<string | undefined>();
  useEffect(() => {
    let live = true;
    if (done && spaceId) {
      void reportId(spaceId, edit.kind as Exclude<typeof edit.kind, "doc">, edit.code).then(
        (id) => live && setFileId(id),
      );
    }
    return () => {
      live = false;
    };
  }, [done, spaceId, edit.kind, edit.code]);
  const summary = preview?.summary;
  const html =
    edit.kind === "dataapp" && preview && "create" in preview.change
      ? ((preview.change.create as { config?: { html?: string } }).config?.html ?? "")
      : "";
  return (
    <div
      className="bg-foreground/[0.025] ring-foreground/[0.05] space-y-2 rounded-[10px] p-2.5 ring-[0.5px]"
      data-slot="proposal-edit"
      data-source={edit.kind}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">
          {fresh ? t.createBadge(kindLabel(edit.kind)) : kindLabel(edit.kind)}
        </Badge>
        <span className="font-mono text-sm">{edit.code}</span>
        {edit.name && edit.name !== edit.code ? <span className="text-sm">{edit.name}</span> : null}
        {item ? (
          <span
            className={`ml-auto text-xs ${done ? "text-success" : "text-warning-foreground"}`}
            data-status={item.status}
          >
            {itemPhrase(item)}
          </span>
        ) : null}
      </div>
      {phase === "pending" || !item ? (
        <ul
          className="text-muted-foreground list-disc space-y-0.5 pl-5 text-xs"
          data-slot="proposal-source-summary"
        >
          {summary?.kind === "chart" ? (
            <>
              <li>{t.reportChartLine(summary.modelName, summary.view, summary.chartType)}</li>
              <li>
                {t.reportFieldsLine(
                  summary.dimensions.join("、") || "—",
                  summary.measures.join("、") || "—",
                )}
              </li>
            </>
          ) : null}
          {summary?.kind === "dashboard" ? (
            <>
              <li>
                {summary.existing
                  ? t.reportAddTiles(summary.tiles.length)
                  : t.reportNewDashboard(summary.tiles.length)}
              </li>
              {summary.tiles.map((chart) => (
                <li key={chart}>
                  {kindLabel("chart")} {chart}
                </li>
              ))}
            </>
          ) : null}
          {summary?.kind === "dataapp" ? (
            <li>
              {summary.replacing
                ? t.dataappReplacing(summary.chars)
                : t.dataappChars(summary.chars)}
            </li>
          ) : null}
        </ul>
      ) : null}
      {preview?.warnings.map((warning) => (
        <p
          key={warning.kind}
          className={`text-xs ${warning.kind === "dashboardFilters" ? "text-warning-foreground" : "text-destructive"}`}
          data-slot={`proposal-warning-${warning.kind}`}
        >
          {warning.kind === "liveChanged"
            ? t.liveChangedWarning()
            : warning.kind === "dropped"
              ? t.droppedWarning(warning.count)
              : t.dashboardFiltersWarning(warning.count)}
        </p>
      ))}
      {previewError ? (
        <p className="text-destructive text-xs" data-slot="proposal-compile-error">
          {t.compileFailed(
            previewError instanceof Error ? previewError.message : String(previewError),
          )}
        </p>
      ) : null}
      {summary?.kind === "dataapp" && summary.diff && phase === "pending" ? (
        <div className="overflow-hidden rounded-md border" data-slot="proposal-whole-diff">
          <CodeDiff
            path="index.html"
            original={summary.diff.original}
            modified={summary.diff.modified}
            label={`${edit.kind}/${edit.code}`}
            maxHeight="320px"
          />
        </div>
      ) : null}
      {html && phase === "pending" ? (
        <details className="text-xs" data-slot="proposal-source-html">
          <summary className="text-muted-foreground cursor-pointer">{t.viewSource()}</summary>
          <pre className="bg-muted mt-1 max-h-64 overflow-auto rounded px-2 py-1 font-mono whitespace-pre-wrap">
            {html}
          </pre>
        </details>
      ) : null}
      {phase === "pending" || !item ? (
        <div className="space-y-0.5" data-slot="proposal-permission">
          <p className="text-muted-foreground text-xs">{t.reportPermissionHint()}</p>
          {edit.kind === "dataapp" ? (
            <p className="text-warning-foreground text-xs">{t.dataappPublicHint()}</p>
          ) : null}
        </div>
      ) : null}
      {item && item.status === "applied" && appliedNote(item) ? (
        <p className="text-warning-foreground text-xs" data-slot="proposal-applied-note">
          {appliedNote(item)}
        </p>
      ) : null}
      {item?.errors?.length ? (
        <div className="space-y-1 text-xs" data-slot="proposal-errors">
          <p className="text-destructive">{t.errorsBlock(item.errors.length)}</p>
          <ul className="text-muted-foreground list-disc pl-5">
            {item.errors.map((error, index) => (
              <li key={index}>
                {error.path}：{error.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {done && item?.status === "applied" && !fresh ? (
        <AppliedChanges
          spaceId={spaceId}
          edit={edit}
          entry={entry}
          {...(edit.kind === "dataapp"
            ? {
                path: "index.html",
                textOf: (definition: unknown) =>
                  (definition as { config?: { html?: string } } | null)?.config?.html ?? "",
              }
            : {})}
        />
      ) : null}
      {done || undo ? (
        <div className="flex flex-wrap items-center gap-3">
          {done ? (
            <Link
              className="text-primary text-xs hover:underline"
              href={editorHref(edit.kind, edit.code, fileId)}
            >
              {t.openInEditor()}
            </Link>
          ) : null}
          {undo ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={undo.busy || !!undo.disabledReason}
              onClick={undo.run}
              data-slot="proposal-undo"
            >
              {undo.busy ? t.undoing() : fresh ? t.undoCreated() : t.undo()}
            </Button>
          ) : null}
        </div>
      ) : null}
      {undo?.disabledReason ? (
        <p className="text-muted-foreground text-xs" data-slot="proposal-undo-hold">
          {undo.disabledReason}
        </p>
      ) : null}
      {undo?.note ? (
        <p className="text-warning-foreground text-xs" data-slot="proposal-undo-note">
          {undo.note}
        </p>
      ) : null}
    </div>
  );
}






export function ProposalCard({
  part,
  answered,
  confirmed,
}: {
  part: UiPart;
  answered: boolean;
  confirmed: boolean;
}) {
  useLocale();
  const { sendText, spaceId, sessionId } = useAssistantActions();
  const index = useAssistantIndex();
  const client = useQueryClient();
  const { me, tenant, actor } = useSpaceIdentity();
  const owner = me.data?.actor_id ?? "";

  const canRun = useDatasetExec(spaceId)("run");
  const onRepair = (message: string) => sendText?.(message) ?? false;
  const proposal = proposalOf(part.input);
  const key = proposal ? proposalKey(String(part.toolCallId), proposal) : "";


  const [local, setLocal] = useState<Receipt | null>(null);

  const [outbox, setOutbox] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);

  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const sentRef = useRef<Receipt | null>(null);
  const [undoMap, setUndoMap] = useState<UndoMap | null>(() => (key ? loadUndo(key) : null));
  const [undoing, setUndoing] = useState<string | null>(null);
  const [undoNotes, setUndoNotes] = useState<Record<string, string>>({});
  const receipt = local ?? index.receipts.get(key) ?? undefined;
  const phase = cardPhase({ partState: String(part.state), receipt, answered, confirmed });

  const apply = useApplyStateIn(spaceId);
  const mode = liveMode(apply.state, proposal?.edits ?? []);

  const [withReports, setWithReports] = useState<CodeApplyItem[]>([]);
  const [asyncItem, setAsyncItem] = useState<CodeApplyItem | null>(null);
  const [queued, setQueued] = useState<CodeApplyRecord | null>(null);

  useEffect(() => {
    if (!outbox || !sendText) return;
    const attempt = () => {
      if (sentRef.current === outbox || !sendText(receiptText(outbox))) return;
      sentRef.current = outbox;
      window.clearInterval(timer);
      setOutbox(null);
    };
    const timer = window.setInterval(attempt, 300);
    attempt();
    return () => window.clearInterval(timer);
  }, [outbox, sendText]);


  const currents = useQueries({
    queries: (proposal?.edits ?? []).map((edit) =>
      currentQuery(spaceId, key, edit, phase === "pending", mode !== null),
    ),
  });


  const ctx = useMemo(
    () =>
      spaceId && sessionId
        ? compileContext({ spaceId, sessionId, owner, index, live: mode !== null })
        : null,
    [spaceId, sessionId, owner, index, mode],
  );
  const sources = useQueries({
    queries: (proposal?.edits ?? []).map((edit, at) => ({
      queryKey: ["assistant", "proposal-source", spaceId, key, at],
      enabled: phase === "pending" && !!ctx && isSource(edit),
      staleTime: 5_000,
      retry: false,
      queryFn: () =>
        compileSource(edit as SourceChange, ctx!, pendingBefore(proposal!.edits, at, index)),
    })),
  });
  const previews: Preview[] = (proposal?.edits ?? []).map((edit, at) =>
    !isSource(edit)
      ? undefined
      : sources[at]?.data
        ? { warnings: sources[at].data.warnings }
        : sources[at]?.isError
          ? "error"
          : undefined,
  );
  const { ready, stale } = proposalReadiness(
    proposal?.edits ?? [],
    currents.map((q) => q.data),
    previews,
  );
  const exempt = autoExempt(proposal?.edits ?? [], previews);
  const blocked = previews.includes("error");
  const autoEnabled = useAutoApply();
  const autoAllowed = useChatOptions().data?.auto_apply_allowed === true;


  const arrivedLive = useRef(false);
  if (part.state !== "output-available") arrivedLive.current = true;
  const triedAuto = useRef(false);
  const approveRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (triedAuto.current) return;
    const canAct = phase === "pending" && !!sendText && !!spaceId && !!sessionId;
    const go = shouldAutoApply({
      enabled: autoEnabled,
      allowed: autoAllowed,
      phase,
      arrivedLive: arrivedLive.current,
      stale,

      ready: ready && apply.loaded,
      canAct,

      exempt: exempt || mode !== null,
    });
    if (!go) return;
    triedAuto.current = true;
    void approveRef.current?.();
  }, [
    autoEnabled,
    autoAllowed,
    phase,
    stale,
    ready,
    exempt,
    sendText,
    spaceId,
    sessionId,
    apply.loaded,
    mode,
  ]);

  if (!proposal) {
    return (
      <div className="text-muted-foreground w-full text-sm" data-slot="proposal-card">
        {t.drafting()}
      </div>
    );
  }

  const finish = (items: ReceiptItem[]) => {
    const next = { call: key, items };
    setLocal(next);
    setOutbox(next);
  };
  const refreshCode = () =>
    void client.invalidateQueries({ queryKey: ["code", `${tenant}:${actor}`, spaceId] });
  const approve = async () => {
    if (!spaceId || !sessionId || busy) return;
    setBusy(true);
    try {
      const { edits, edited } = withOverrides(proposal.edits, overrides);
      if (mode === "async") {


        const prepared: CodeApplyItem[] = [];
        for (const edit of edits) {
          const change = isSource(edit) ? (await compileSource(edit, ctx!)).change : edit;
          const one = await prepareAsync(spaceId, change as EditChange | CreateChange);
          if ("item" in one) {
            finish(
              edits.map((e) =>
                e === edit ? one.item : { ...refOf(e), status: "skipped" as const },
              ),
            );
            return;
          }
          prepared.push(one.apply);
        }
        const main = prepared.findIndex((p) => p.kind === "model" || p.kind === "dataset");
        setWithReports(prepared.filter((_p, i) => i !== main));
        setAsyncItem(prepared[main]);
        return;
      }
      const result = await applyProposal({
        spaceId,
        sessionId,
        edits,
        compile: ctx ? (item) => compileSource(item, ctx) : undefined,
        live: mode === "sync",
      });
      if (Object.keys(result.undo).length) {
        saveUndo(key, result.undo);
        setUndoMap(result.undo);
      }

      finish(
        result.items.map((item) => {
          const mine = edited.filter((e) => e.kind === item.kind && e.code === item.code);
          return mine.length
            ? { ...item, edited: mine.map((e) => ({ path: e.path, value: e.value })) }
            : item;
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      finish(proposal.edits.map((e) => ({ ...refOf(e), status: "failed", message })));
    } finally {
      setBusy(false);
      refreshCode();
    }
  };
  approveRef.current = approve;
  const reject = () => finish(proposal.edits.map((e) => ({ ...refOf(e), status: "rejected" })));
  const undoOne = async (edit: ProposedEdit) => {
    const id = `${edit.kind}/${edit.code}`;
    const entry = undoMap?.[id];
    if (!spaceId || !sessionId || !entry || undoing) return;
    setUndoing(id);
    try {
      const result = await undoApplied({
        spaceId,
        sessionId,
        kind: edit.kind,
        code: edit.code,
        entry,
      });
      if (result.status === "undone") {
        const rest = { ...undoMap };
        delete rest[id];
        if (Object.keys(rest).length) saveUndo(key, rest);
        else dropUndo(key);
        setUndoMap(rest);

        finish(
          (receipt?.items ?? []).map((i) =>
            i.kind === edit.kind && i.code === edit.code
              ? {
                  kind: i.kind,
                  code: i.code,
                  ...(i.created ? { created: true as const } : {}),
                  status: "undone",
                }
              : i,
          ),
        );
      } else {
        setUndoNotes((notes) => ({
          ...notes,
          [id]:
            result.status === "conflict" ? t.undoConflict() : t.resultFailed(result.message ?? ""),
        }));
      }
    } finally {
      setUndoing(null);
      refreshCode();
    }
  };
  const itemOf = (edit: ProposedEdit) =>
    receipt?.items.find((i) => i.kind === edit.kind && i.code === edit.code);
  const wrote = receipt?.items.some((i) => i.status === "applied");

  const undoFor = (edit: ProposedEdit) => {
    const id = `${edit.kind}/${edit.code}`;
    const note = undoNotes[id];
    if (itemOf(edit)?.status !== "applied" || !undoMap?.[id] || !sendText) return undefined;

    const used =
      edit.kind === "chart" &&
      proposal.edits.some(
        (other) =>
          isSource(other) &&
          other.kind === "dashboard" &&
          other.tiles?.some((tile) => tile.chart === edit.code) &&
          itemOf(other)?.status === "applied" &&
          !!undoMap?.[`${other.kind}/${other.code}`],
      );
    return {
      busy: undoing === id,
      note,
      run: () => void undoOne(edit),
      ...(used ? { disabledReason: t.undoDashboardFirst() } : {}),
    };
  };
  const canAct = phase === "pending" && !!sendText;

  return (
    <div
      className={cn(CARD, phase === "pending" ? CARD_WAITING : CARD_QUIET, "space-y-3 p-3")}
      data-slot="proposal-card"
      data-phase={phase}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium">{proposal.summary}</p>
        <span className="text-muted-foreground shrink-0 text-xs">
          {phase === "pending"
            ? t.waitingApproval()
            : phase === "resolved"
              ? t.handled()
              : phase === "ignored"
                ? t.ignored()
                : phase === "unclear"
                  ? t.unclear()
                  : t.drafting()}
        </span>
      </div>
      {proposal.edits.map((edit, editIndex) =>
        isCreate(edit) ? (
          <CreateBlock
            key={`${edit.kind}/${edit.code}`}
            edit={edit}
            item={itemOf(edit)}
            undo={undoFor(edit)}
            spaceId={spaceId}
            canRun={canRun}
            onRepair={onRepair}
          />
        ) : isEdit(edit) ? (
          <ChangeBlock
            key={`${edit.kind}/${edit.code}`}
            edit={edit}
            editIndex={editIndex}
            overrides={overrides}
            onOverride={(opIndex, text) =>
              setOverrides((current) => {
                const next = { ...current };
                if (text === null) delete next[`${editIndex}:${opIndex}`];
                else next[`${editIndex}:${opIndex}`] = text;
                return next;
              })
            }
            current={currents[editIndex]?.data}
            phase={phase}
            item={itemOf(edit)}
            undo={undoFor(edit)}
            spaceId={spaceId}
            entry={undoMap?.[`${edit.kind}/${edit.code}`]}
            canRun={canRun}
            onRepair={onRepair}
          />
        ) : (
          <SourceBlock
            key={`${edit.kind}/${edit.code}`}
            edit={edit}
            item={itemOf(edit)}
            undo={undoFor(edit)}
            preview={sources[editIndex]?.data}
            previewError={sources[editIndex]?.error}
            phase={phase}
            spaceId={spaceId}
            entry={undoMap?.[`${edit.kind}/${edit.code}`]}
          />
        ),
      )}
      {wrote && !receipt?.items.some(isLiveItem) ? (
        <p className="text-muted-foreground text-xs">{t.publishToGoLive()}</p>
      ) : null}
      {queued && spaceId ? (
        <ApplyProgress spaceId={spaceId} record={queued} onDone={() => refreshCode()} />
      ) : null}
      {asyncItem && spaceId ? (
        <ApplyDialog
          spaceId={spaceId}
          name={asyncItem.code}
          item={asyncItem}
          headers={sessionId ? viaAssistant(sessionId) : undefined}
          request={apply.state.review}
          withReports={withReports}
          onClose={() => setAsyncItem(null)}
          onQueued={(record) => {
            setAsyncItem(null);
            const requested = record.state === "pending_review";
            if (!requested) setQueued(record);
            const { edited } = withOverrides(proposal.edits, overrides);

            finish(
              proposal.edits.map((edit) => {
                const mine = edited.filter((e) => e.kind === edit.kind && e.code === edit.code);
                return {
                  ...refOf(edit),
                  status: "applied" as const,
                  message: requested ? REQUESTED_NOTE : QUEUED_NOTE,
                  ...(mine.length
                    ? { edited: mine.map((e) => ({ path: e.path, value: e.value })) }
                    : {}),
                };
              }),
            );
            refreshCode();
          }}
        />
      ) : null}
      {phase === "unclear" ? <UnclearNotice /> : null}
      {phase === "pending" ? (
        <div className="space-y-2">
          {!spaceId ? <p className="text-warning-foreground text-xs">{t.noSpace()}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!canAct || busy || !spaceId || blocked}
              onClick={approve}
            >
              {busy ? t.applying() : mode ? t.approveLive() : t.approve()}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canAct || busy}
              onClick={reject}
            >
              {t.reject()}
            </Button>
            <span className="text-muted-foreground text-xs">
              {mode === "sync"
                ? t.liveHint()
                : mode === "async"
                  ? t.asyncHint()
                  : t.draftOnlyHint()}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
