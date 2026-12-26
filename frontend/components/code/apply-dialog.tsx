"use client";














import { Loader2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import { FailureIssueTree } from "@/components/code/failure-issues";
import { ModelRowPolicy } from "@/components/semantic-model/model-row-policy";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import {
  isApplyConflict,
  loadConflict,
  rebaseItem,
  type ApplyConflict,
} from "@/lib/apply-conflict";
import { applyText } from "@/lib/apply-flow";
import { followReportRenames } from "@/lightdash/adapter";
import {
  applyErrorOf,
  applyGate,
  applyModel,
  approveApply,
  checkApply,
  newApplyKey,
  onlyNeedsAdmin,
  returnApply,
} from "@/lib/code-apply";
import { fetchResource, type CodeResourceKind } from "@/lib/code-change";
import { definitionYaml } from "@/lib/code-diff";
import type {
  CodeAccessRef,
  CodeDependents,
  CodeRetireDataset,
  CodeApplyCheck,
  CodeApplyItem,
  CodeApplyRecord,
  CodeImpactReport,
  CodeResourceDocument,
  SemanticModelDraft,
} from "@/lib/contracts.gen";
import { modelApplyText as text } from "@/lib/model-apply-text";
import { formatTime } from "@/lib/tasks";
import { needsFollowers, prepareFollowers, renamesOf, type Prepared } from "@/lib/rename-follow";

const CodeDiff = dynamic(() => import("./code-editor").then((m) => m.CodeDiff), { ssr: false });


function titleOf(kind: string, name: string): string {
  if (kind === "dataset") return text.titleDataset(name);
  if (kind === "workflow") return text.titleWorkflow(name);
  if (kind === "table") return text.titleTable(name);
  if (kind === "script") return text.titleScript(name);
  return text.dialogTitle(name);
}

function summaryOf(kind: string, check: CodeApplyCheck): string {
  const clear = check.blockers.length === 0;
  const using = check.using ?? 0;
  if (kind === "model") return clear ? text.nothingBreaks() : text.using(using);
  if (kind === "dataset") return clear ? text.nothingBreaks() : text.usingModels(using);
  return clear ? text.nothingBlocks() : text.usingFlows(using);
}

function Reports({ reports, hidden }: { reports: CodeImpactReport[]; hidden: number }) {
  return (
    <ul className="grid max-h-48 gap-1 overflow-auto text-xs" data-testid="apply-reports">
      {reports.map((r) => (
        <li
          key={`${r.space_id}:${r.id}`}
          className="rounded border px-2 py-1"
          data-testid="apply-report"
        >
          <span className="font-medium">{r.name || r.id}</span>
          <span className="text-muted-foreground">
            {" · "}
            {r.same_space ? text.thisSpace() : r.space_name}
          </span>
          {r.problems.map((p) => (
            <span key={p} className="text-muted-foreground block break-words">
              {p}
            </span>
          ))}
        </li>
      ))}
      {hidden > 0 && (
        <li className="text-muted-foreground px-2" data-testid="apply-hidden">
          {text.hidden(hidden)}
        </li>
      )}
    </ul>
  );
}


function Conflict({ conflict, item }: { conflict: ApplyConflict; item: CodeApplyItem }) {
  const title = !conflict.live
    ? text.conflictDeleted()
    : conflict.by
      ? text.conflictBy(conflict.by)
      : text.conflictSomeone();
  return (
    <div className="grid gap-2 text-sm" data-testid="apply-conflict">
      <Alert variant="destructive">
        <AlertDescription className="grid gap-1">
          <span className="font-medium" data-testid="apply-conflict-title">
            {title}
          </span>
          <span>{text.conflictHint()}</span>
        </AlertDescription>
      </Alert>
      <div className="overflow-hidden rounded border" data-testid="apply-conflict-diff">
        <CodeDiff
          path={`${item.kind}/${item.code}.yaml`}
          original={conflict.live ? definitionYaml(conflict.live.definition) : ""}
          modified={item.op === "delete" ? "" : definitionYaml(item.definition)}
          label={text.conflictDiff()}
          maxHeight="40vh"
        />
      </div>
    </div>
  );
}


function Following({ check, failed }: { check: CodeApplyCheck; failed: Prepared["failed"] }) {
  const items = (check.follow ?? []).filter((f) => f.included || f.auto);
  const renames = renamesOf(check);
  if (!items.length && !failed.length) return null;
  return (
    <div className="grid gap-1" data-testid="apply-follow">
      {items.length > 0 && (
        <>
          <p className="font-medium">{text.followTitle()}</p>
          {renames.length > 0 && (
            <p className="text-muted-foreground text-xs" data-testid="apply-renames">
              {text.renames(
                renames
                  .filter(
                    (r) => r.type === "view" || !/_(raw|day|week|month|quarter|year)$/.test(r.from),
                  )
                  .map((r) => `${r.from} → ${r.to}`)
                  .join("、"),
              )}
            </p>
          )}
          <ul className="grid max-h-40 gap-1 overflow-auto text-xs">
            {items.map((f) => (
              <li
                key={`${f.kind}:${f.code}`}
                className="rounded border px-2 py-1"
                data-testid="apply-follow-item"
              >
                <span className="font-medium">{f.name || f.code}</span>
                {(f.changes ?? []).length > 0 && (
                  <span className="text-muted-foreground"> · {(f.changes ?? []).join("、")}</span>
                )}
                {(f.removed ?? []).length > 0 && (
                  <span className="text-muted-foreground block" data-testid="apply-follow-removed">
                    {text.followRemoved((f.removed ?? []).join("、"))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {failed.length > 0 && (
        <p className="text-warning-foreground text-xs" data-testid="apply-follow-failed">
          {text.followFailed(failed.map((f) => `${f.code}（${f.error}）`).join("、"))}
        </p>
      )}
    </div>
  );
}

export function ApplyDialog({
  spaceId,
  name,
  item,
  onClose,
  onQueued,
  discardDraft = false,
  headers,
  request = false,
  approveId,
  withReports = [],
  onDiscardMine,
}: {
  spaceId: string;
  name: string;
  item: CodeApplyItem;

  discardDraft?: boolean;

  headers?: Record<string, string>;

  request?: boolean;

  approveId?: string;

  withReports?: CodeApplyItem[];

  onDiscardMine?: (live: CodeResourceDocument | null) => void;
  onClose: () => void;
  onQueued: (record: CodeApplyRecord) => void;
}) {
  useLocale();
  const [check, setCheck] = useState<CodeApplyCheck | null>(null);
  const [error, setError] = useState("");
  const [refreshed, setRefreshed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [following, setFollowing] = useState(false);
  const [prepared, setPrepared] = useState<Prepared>({ followers: [], failed: [] });

  const [current, setCurrent] = useState(item);
  const [conflict, setConflict] = useState<ApplyConflict | null>(null);

  const [retire, setRetire] = useState<string[]>([]);

  const [recheck, setRecheck] = useState(0);
  useEffect(() => setCurrent(item), [item]);

  const key = useRef(newApplyKey());

  useEffect(() => {
    let alive = true;
    setCheck(null);
    setError("");
    setConflict(null);
    setPrepared({ followers: [], failed: [] });
    (async () => {
      const datasets = retire;
      const first = await checkApply(spaceId, current, [], withReports, datasets);
      if (!alive) return;
      if (!needsFollowers(first)) return setCheck(first);

      setFollowing(true);
      const ready = await prepareFollowers(
        first,
        (kind, code) => fetchResource(spaceId, null, kind as CodeResourceKind, code),
        followReportRenames,
      );
      if (!alive) return;
      setPrepared(ready);
      setCheck(
        ready.followers.length
          ? await checkApply(spaceId, current, ready.followers, withReports, datasets)
          : first,
      );
    })()
      .catch(async (e) => {
        if (!alive) return;
        if (!isApplyConflict(e)) return setError(e instanceof Error ? e.message : String(e));
        const found = await loadConflict(spaceId, current).catch(() => null);
        if (!alive) return;
        if (found) setConflict(found);
        else setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => alive && setFollowing(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceId, current, retire, recheck]);

  function rebase() {
    if (!conflict) return;
    setRefreshed(false);
    setConfirmed(false);
    key.current = newApplyKey();
    setCurrent(rebaseItem(current, conflict.live));
  }

  function discardMine() {
    const live = conflict?.live ?? null;
    onClose();
    onDiscardMine?.(live);
  }

  const gate = applyGate(check, confirmed, request);

  const askAdmin = !request && !approveId && onlyNeedsAdmin(check);
  const adminGate = applyGate(check, confirmed, true);

  async function sendBack() {
    if (!approveId) return;
    setBusy(true);
    setError("");
    try {
      onQueued(await returnApply(spaceId, approveId, note.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function submit(asRequest = request) {
    if (!check) return;
    setBusy(true);
    setError("");
    try {
      const record = approveId
        ? await approveApply(spaceId, approveId, { check_id: check.check_id, comment: note })
        : await applyModel(spaceId, current, {
            key: key.current,
            checkId: check.check_id,
            confirmRecreated: confirmed,
            note,
            discardDraft,
            headers,
            followers: prepared.followers,
            request: asRequest,
            withReports,
            withDatasets: retire,
          });
      onQueued(record);
    } catch (e) {
      const known = applyErrorOf(e);
      const fresh = known?.params.check as CodeApplyCheck | undefined;
      if ((known?.code === "CHECK_STALE" || known?.code === "APPLY_BLOCKED") && fresh) {
        setCheck(fresh);
        setRefreshed(known.code === "CHECK_STALE");
        setConfirmed(false);
      } else if (isApplyConflict(e) && !approveId) {
        const found = await loadConflict(spaceId, current).catch(() => null);
        if (found) {
          setCheck(null);
          setConflict(found);
        } else setError(e instanceof Error ? e.message : String(e));
      } else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className={conflict ? "sm:max-w-3xl" : "sm:max-w-lg"}
        data-testid="apply-dialog"
      >
        <DialogHeader>
          <DialogTitle>{titleOf(current.kind, name)}</DialogTitle>
          {check && <DialogDescription>{summaryOf(current.kind, check)}</DialogDescription>}
        </DialogHeader>
        {conflict && <Conflict conflict={conflict} item={current} />}
        {!check && !error && !conflict && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            {following ? text.following() : text.checking()}
          </p>
        )}
        {refreshed && (
          <Alert data-testid="apply-refreshed">
            <AlertDescription>{text.refreshed()}</AlertDescription>
          </Alert>
        )}
        {check && (
          <div className="grid gap-3 text-sm">
            {check.blockers
              .filter((b) => b.kind !== "recreated")
              .map((b, index) => (
                <Alert
                  key={`${b.kind}:${index}`}
                  variant="destructive"
                  data-testid="apply-blocker"
                  data-kind={b.kind}
                >
                  <AlertDescription className="grid gap-2">
                    <span className="break-words">{b.message}</span>
                    {b.issues?.length ? (
                      <FailureIssueTree issues={b.issues} className="max-h-[40vh]" />
                    ) : null}
                    {b.kind === "row_policy" &&
                      current.kind === "model" &&
                      current.op !== "delete" &&
                      current.definition && (

                        <div className="text-foreground" data-testid="apply-row-policy">
                          <ModelRowPolicy
                            spaceId={spaceId}
                            code={current.code}
                            draft={current.definition as unknown as SemanticModelDraft}
                            published={false}
                            onSaved={() => setRecheck((n) => n + 1)}
                          />
                        </div>
                      )}
                  </AlertDescription>
                </Alert>
              ))}

            {(check.warnings ?? []).map((warning, index) => (
              <Alert key={`warning:${index}`} data-testid="apply-warning">
                <AlertDescription className="break-words">{warning}</AlertDescription>
              </Alert>
            ))}
            <Following check={check} failed={prepared.failed} />
            {(check.broken.length > 0 || (check.hidden_broken ?? 0) > 0) && (
              <div className="grid gap-1">
                <p className="font-medium">{text.broken()}</p>
                <Reports reports={check.broken} hidden={check.hidden_broken ?? 0} />
              </div>
            )}
            {gate.needsConfirm && (
              <div className="grid gap-1">
                <p className="font-medium">{text.recreated()}</p>
                <Reports reports={check.recreated ?? []} hidden={check.hidden_recreated ?? 0} />
                <Label className="flex items-center gap-2 font-normal">
                  <Checkbox
                    checked={confirmed}
                    onCheckedChange={(v) => setConfirmed(v === true)}
                    data-testid="apply-confirm-recreated"
                  />
                  {text.confirmRecreated()}
                </Label>
              </div>
            )}
            <RetireDatasets
              items={check.retire_datasets ?? []}
              disabled={busy}
              onToggle={(code, on) =>
                setRetire((was) => (on ? [...was, code] : was.filter((c) => c !== code)))
              }
            />
            {check.dependents && <Dependents deps={check.dependents} />}
            <AccessRefs refs={check.access_refs ?? []} />
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={approveId ? text.returnReason() : text.note()}
              maxLength={500}
              rows={2}
            />
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {applyText.cancel()}
          </Button>
          {approveId && (
            <Button
              variant="outline"
              onClick={() => void sendBack()}
              disabled={busy}
              data-testid="apply-return"
            >
              {text.returnIt()}
            </Button>
          )}
          {conflict && (
            <>
              <Button
                variant="outline"
                onClick={discardMine}
                disabled={busy}
                data-testid="apply-discard-mine"
              >
                {text.discardMine()}
              </Button>
              <Button onClick={rebase} disabled={busy} data-testid="apply-rebase">
                {text.rebase()}
              </Button>
            </>
          )}
          {askAdmin && (
            <Button
              variant="outline"
              onClick={() => void submit(true)}
              disabled={busy || !adminGate.canApply}
              data-testid="apply-ask-admin"
            >
              {text.askAdmin()}
            </Button>
          )}
          {!conflict && (
            <Button
              onClick={() => void submit()}
              disabled={busy || !gate.canApply}
              data-testid="apply-submit"
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {approveId ? text.approve() : request ? text.submitRequest() : applyText.apply()}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function AccessRefs({ refs }: { refs: readonly CodeAccessRef[] }) {
  if (!refs.length) return null;
  const why = (r: CodeAccessRef) => {
    if (r.reason === "model_deleted") return text.accessModelDeleted();
    if (r.reason === "view_deleted") return text.accessViewDeleted();
    if (r.reason === "fields_deleted") return text.accessFieldsDeleted((r.fields ?? []).join("、"));
    const moves = [
      ...(r.to_view && r.to_view !== r.view ? [`${r.view} → ${r.to_view}`] : []),
      ...Object.entries(r.to_fields ?? {}).map(([a, b]) => `${a} → ${b}`),
    ];
    return text.accessRenamed(moves.join("、"));
  };
  return (
    <div className="grid gap-1" data-testid="apply-access-refs">
      <p className="font-medium">{text.accessRefs()}</p>
      <ul className="text-muted-foreground grid gap-0.5 text-xs">
        {refs.map((r) => (
          <li key={`${r.kind}:${r.id}:${r.view}:${r.reason}`} className="break-words">
            {r.kind === "group" ? text.accessGroup(r.name) : text.accessOverride(r.name)} · {r.view}
            ：{why(r)}
          </li>
        ))}
      </ul>
    </div>
  );
}



function RetireDatasets({
  items,
  disabled,
  onToggle,
}: {
  items: CodeRetireDataset[];
  disabled: boolean;
  onToggle: (code: string, on: boolean) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="grid gap-1" data-testid="apply-retire-datasets">
      <p className="font-medium">{text.retireTitle()}</p>
      <p className="text-muted-foreground text-xs">{text.retireHint()}</p>
      {items.map((d) => (
        <div key={d.code} className="grid gap-0.5">
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox
              checked={!!d.included}
              disabled={disabled || !!d.blocked?.length}
              onCheckedChange={(v) => onToggle(d.code, v === true)}
              data-testid="apply-retire-dataset"
            />
            <span className="min-w-0 truncate" title={d.code}>
              {d.name}
            </span>
          </Label>
          {d.blocked?.length ? (
            <p className="text-muted-foreground ml-6 text-xs break-words">
              {text.retireBlocked(d.blocked.join("；"))}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Dependents({ deps }: { deps: CodeDependents }) {
  const usage = deps.usage;
  const lines = [
    deps.reports ? text.depReports(deps.reports, deps.report_spaces ?? 0) : null,
    deps.access?.length ? text.depAccess(deps.access.length) : null,
    deps.row_policy_environments?.length
      ? text.depRowPolicy(deps.row_policy_environments.join("、"))
      : null,
    deps.metrics?.length
      ? text.depMetrics(
          deps.metrics.length,
          deps.metrics
            .slice(0, 5)
            .map((m) => m.name)
            .join("、") + (deps.metrics.length > 5 ? "…" : ""),
        )
      : null,
    usage?.total
      ? text.depUsage(
          usage.days,
          usage.total,
          usage.actors ?? 0,
          formatTime(usage.last_at),
          Object.entries(usage.by_channel ?? {})
            .map(([k, n]) => `${k} ${n}`)
            .join(" · "),
        )
      : null,
  ].filter((line): line is string => line !== null);
  if (!lines.length) return null;
  return (
    <div className="grid gap-1" data-testid="apply-dependents">
      <p className="font-medium">{text.dependents()}</p>
      <ul className="text-muted-foreground grid gap-0.5 text-xs">
        {lines.map((line) => (
          <li key={line} className="break-words">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}
