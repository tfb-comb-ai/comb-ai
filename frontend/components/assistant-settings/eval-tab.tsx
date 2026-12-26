"use client";

import { UserRef } from "@/components/user-ref";
import { ChevronDown, Loader2, Play } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { useState } from "react";
import { toast } from "sonner";

import { EvalCaseDialog, expectsLabel } from "@/components/assistant-settings/eval-case-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useLocale } from "@/i18n/provider";
import type { EvalCaseOut, EvalRunOut } from "@/lib/assistant.gen";
import {
  useDeleteEvalCase,
  useEvalCases,
  useEvalRuns,
  useRecomputeEvalCase,
  useSaveEvalCase,
  useStartEvalRun,
} from "@/lib/assistant/admin-hooks";
import {
  caseToForm,
  formToCaseSave,
  hasRunning,
  liftOf,
  querySummary,
} from "@/lib/assistant/evals";
import { t } from "@/lib/assistant/text";
import { confirmDialog } from "@/lib/confirm";

const outcomeLabel = (outcome: "passed" | "failed" | "not_scored"): string =>
  ({
    passed: t.evalOutcomePassed(),
    failed: t.evalOutcomeFailed(),
    not_scored: t.evalOutcomeNotScored(),
  })[outcome];

const statusLabel = (status: EvalRunOut["status"]): string =>
  ({ running: t.statusRunning(), done: t.statusCompleted(), failed: t.evalRunAborted() })[status];





export function EvalTab() {
  const { locale: uiLocale } = useLocale();
  const cases = useEvalCases();
  const runs = useEvalRuns();
  const start = useStartEvalRun();
  const save = useSaveEvalCase();
  const remove = useDeleteEvalCase();
  const recompute = useRecomputeEvalCase();
  const [editing, setEditing] = useState<EvalCaseOut | "new" | null>(null);

  const [staleOnly, setStaleOnly] = useState(false);
  if (cases.isPending) return <Skeleton className="h-48 w-full" />;

  const list = cases.data ?? [];
  const running = hasRunning(runs.data);
  const enabledCount = list.filter((c) => c.enabled).length;
  const when = (iso: string) => new Date(iso).toLocaleString(uiLocale);
  const questionOf = (caseId: string) => list.find((c) => c.id === caseId)?.question;

  const toggle = (c: EvalCaseOut, enabled: boolean) => {

    const result = formToCaseSave({ ...caseToForm(c), enabled });
    if (!result.ok) return;
    save.mutate({ id: c.id, payload: result.value }, { onError: (e) => toast.error(e.message) });
  };
  const lift = liftOf(runs.data);
  const pct = (value: number) => `${(value * 100).toFixed(0)}%`;
  const signedPct = (value: number) => `${value > 0 ? "+" : ""}${(value * 100).toFixed(0)}%`;
  const startRun = (memory: boolean) =>
    start.mutate(memory, {
      onSuccess: () => toast.success(t.evalStarted()),
      onError: (e) => toast.error(e.message),
    });

  const runWithMemory = async () => {
    const ok = await confirmDialog({
      title: t.evalMemoryConfirmTitle(),
      description: t.evalMemoryConfirmBody(),
      confirmLabel: t.runEval(),
    });
    if (ok) startRun(true);
  };
  const askDelete = async (c: EvalCaseOut) => {
    const ok = await confirmDialog({
      title: t.deleteEvalTitle(),
      description: t.deleteEvalBody(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (ok) remove.mutate(c.id, { onError: (e) => toast.error(e.message) });
  };

  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-muted-foreground text-sm">{t.evalHint()}</p>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 text-base font-medium">{t.evalCasesTitle()}</h3>
        <Button variant="outline" onClick={() => setEditing("new")}>
          <Plus /> {t.addEvalCase()}
        </Button>
        <Button
          variant="outline"
          disabled={running || start.isPending || enabledCount === 0}
          data-slot="eval-run-without-memory"
          onClick={() => startRun(false)}
        >
          {t.runEvalWithoutMemory()}
        </Button>
        <Button
          disabled={running || start.isPending || enabledCount === 0}
          title={enabledCount === 0 ? t.runEvalNeedsCase() : undefined}
          data-slot="eval-run"
          onClick={() => void runWithMemory()}
        >
          {running ? <Loader2 className="animate-spin" /> : <Play />}{" "}
          {running ? t.runningEval() : t.runEval()}
        </Button>
      </div>
      {lift ? (
        <p className="text-muted-foreground text-sm" data-slot="eval-lift">
          {t.evalLift(pct(lift.withMemory), pct(lift.withoutMemory), signedPct(lift.delta))}
        </p>
      ) : null}

      {list.length === 0 ? (
        <p className="text-muted-foreground text-sm" data-slot="eval-no-cases">
          {t.noEvalCases()}
        </p>
      ) : null}
      {list.map((c) => {
        const summary = querySummary(c.query);
        return (
          <Card key={c.id} data-slot="eval-case" data-case={c.id}>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="min-w-0 flex-1 text-base break-words">{c.question}</CardTitle>
                <Badge variant="secondary">{expectsLabel(c.expects)}</Badge>
                <Switch
                  aria-label={`${t.enabledLabel()}: ${c.question}`}
                  checked={c.enabled ?? false}
                  onCheckedChange={(on) => toggle(c, on)}
                />
                {c.expects === "answer" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={recompute.isPending && recompute.variables === c.id}
                    onClick={() =>
                      recompute.mutate(c.id, {
                        onSuccess: () => toast.success(t.evalRecomputed()),
                        onError: (e) => toast.error(e.message),
                      })
                    }
                  >
                    {t.recomputeEval()}
                  </Button>
                ) : null}
                <Button size="sm" variant="outline" onClick={() => setEditing(c)}>
                  {t.edit()}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void askDelete(c)}>
                  {t.delete()}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              {(c.warnings ?? []).map((warning) => (
                <p
                  key={warning}
                  role="note"
                  data-slot="eval-warning"
                  className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300"
                >
                  {warning}
                </p>
              ))}
              {c.expects === "answer" ? (
                <>
                  {summary ? (
                    <p className="text-muted-foreground text-xs">
                      {t.viewLabel()} {summary.view} · {t.measuresLabel()}{" "}
                      {summary.measures.join("、") || "—"}
                      {summary.dimensions.length
                        ? ` · ${t.dimensionsLabel()} ${summary.dimensions.join("、")}`
                        : ""}
                    </p>
                  ) : null}
                  {c.expected_preview.length ? (
                    <p className="text-xs" data-slot="eval-preview">
                      {t.evalExpectedPreview(c.expected_preview.join("、"))}
                      <span className="text-muted-foreground">
                        {c.expected_at
                          ? ` · ${t.evalRecomputedAt(when(c.expected_at), c.expected_by ?? "—")}`
                          : ""}
                      </span>
                    </p>
                  ) : (
                    <p className="text-muted-foreground text-xs">{t.evalNotComputed()}</p>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground text-xs">{(c.phrases ?? []).join("、")}</p>
              )}
            </CardContent>
          </Card>
        );
      })}

      <h3 className="pt-2 text-base font-medium">{t.runsTitle()}</h3>
      {runs.data && runs.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.noEvalRuns()}</p>
      ) : null}
      {(runs.data ?? []).map((run) => (
        <Card key={run.id} data-slot="eval-run-row" data-status={run.status}>
          <Collapsible>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={run.status === "failed" ? "destructive" : "secondary"}>
                  {run.status === "running" ? <Loader2 className="size-3 animate-spin" /> : null}
                  {statusLabel(run.status)}
                </Badge>
                <span>{t.evalRunPassed(run.passed, run.total)}</span>
                {run.memory === false ? (
                  <Badge variant="outline">{t.evalRunWithoutMemory()}</Badge>
                ) : null}
                {run.not_scored > 0 ? (
                  <span className="text-muted-foreground">
                    {t.evalRunNotScored(run.not_scored)}
                  </span>
                ) : null}
                <span className="text-muted-foreground flex-1 text-xs">
                  {when(run.started_at)} · <UserRef id={run.started_by} />
                  {run.prompt_version ? ` · ${run.prompt_version}` : ""}
                </span>
                {run.results.length ? (
                  <CollapsibleTrigger asChild>
                    <Button size="sm" variant="ghost">
                      {t.evalShowResults()} <ChevronDown />
                    </Button>
                  </CollapsibleTrigger>
                ) : null}
              </div>
              {run.error ? (
                <p className="text-destructive text-xs" data-slot="eval-run-error">
                  {run.error}
                </p>
              ) : null}
            </CardHeader>
            <CollapsibleContent>
              <CardContent className="space-y-2">
                {run.results.some((r) => r.stale) ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={staleOnly ? "secondary" : "ghost"}
                    aria-pressed={staleOnly}
                    onClick={() => setStaleOnly(!staleOnly)}
                  >
                    {t.evalStaleOnly()}
                  </Button>
                ) : null}
                <ul className="divide-y rounded-md border" data-slot="eval-run-results">
                  {run.results
                    .filter((result) => !staleOnly || result.stale)
                    .map((result) => (
                      <li key={result.case_id} className="space-y-1 px-3 py-2 text-sm">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              result.outcome === "failed"
                                ? "destructive"
                                : result.outcome === "passed"
                                  ? "secondary"
                                  : "outline"
                            }
                          >
                            {outcomeLabel(result.outcome)}
                          </Badge>
                          {result.stale ? (
                            <Badge variant="outline" data-slot="eval-result-stale">
                              {t.evalStale()}
                            </Badge>
                          ) : null}
                          <span className="min-w-0 flex-1 truncate">
                            {questionOf(result.case_id) ?? t.evalCaseDeleted()}
                          </span>
                        </div>
                        {result.failures.map((failure) => (
                          <p key={failure} className="text-muted-foreground text-xs">
                            {failure}
                          </p>
                        ))}
                        {result.expected.length ? (
                          <p className="text-muted-foreground text-xs">
                            {t.evalRunExpected(result.expected.join("、"))}
                          </p>
                        ) : null}
                      </li>
                    ))}
                </ul>
              </CardContent>
            </CollapsibleContent>
          </Collapsible>
        </Card>
      ))}

      {editing ? (
        <EvalCaseDialog
          evalCase={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
