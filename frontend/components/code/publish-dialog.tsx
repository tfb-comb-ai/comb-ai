"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FailureDetails } from "@/components/code/failure-issues";
import { BlockerList, PreflightSummary } from "@/components/code/preflight-summary";
import { useSyncLatest } from "@/components/code/sync-dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useCodeChange, type DraftRef } from "@/lib/code-change";
import { t } from "@/lib/draft-text";
import { watchPublication } from "@/lib/publish-watch";
import {
  confirmState,
  stageOf,
  usePreflight,
  usePublication,
  usePublish,
  type PublishStage,
} from "@/lib/publish";
import { cn } from "@/lib/utils";

const PHASES = ["compile", "build", "wait_builds", "replicas", "models", "switch", "done"];


const phaseLabel = (phase: string | undefined) =>
  phase && PHASES.includes(phase)
    ? translate(`common:codeRepo.deploy.phase.${phase}`)
    : (phase ?? "");


function stageProgress(stage: PublishStage | null): number {
  if (!stage || stage.kind === "queued" || stage.kind === "waiting_approval") return 5;
  if (stage.kind === "live") return 100;
  if (stage.kind === "failed") return 100;
  const index = PHASES.indexOf(stage.phase ?? "");
  return Math.round(((Math.max(index, 0) + 1) / PHASES.length) * 100);
}

export function StageLine({ stage }: { stage: PublishStage | null }) {
  const busy = !stage || stage.kind === "queued" || stage.kind === "running";
  const text = !stage
    ? t.publishing()
    : stage.kind === "live"
      ? t.stageLive()
      : stage.kind === "failed"
        ? stage.hidden
          ? t.stageFailedHidden()
          : stage.error
            ? t.stageFailed(stage.error)
            : t.stageFailedNoReason()
        : stage.kind === "waiting_approval"
          ? t.stageWaitingApproval()
          : stage.kind === "running"
            ? t.stageRunning(phaseLabel(stage.phase))
            : t.stageQueued();
  return (
    <p
      role="status"
      data-stage={stage?.kind ?? "publishing"}
      className={cn(
        "flex items-start gap-2 text-sm",
        stage?.kind === "failed" && "text-destructive",
        stage?.kind === "live" && "text-emerald-600 dark:text-emerald-400",
      )}
    >
      {busy && <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />}
      <span className="min-w-0 break-words">{text}</span>
      {stage?.kind === "failed" && (
        <FailureDetails error={stage.error} issues={stage.issues} className="shrink-0" />
      )}
    </p>
  );
}






export function PublishDialog({
  change,
  mode,
  initialNote = "",
  onClose,
}: {
  change: DraftRef;
  mode: "publish" | "request";

  initialNote?: string;
  onClose: () => void;
}) {
  useLocale();
  const { spaceId, refresh } = useCodeChange();
  const publish = usePublish(spaceId, change.id);
  const preflight = usePreflight(spaceId, change.id);

  const syncLatest = useSyncLatest(change.id, () => void preflight.refetch());
  const [note, setNote] = useState(initialNote);
  const result = publish.data;
  const published = result?.state === "published";
  const progress = usePublication(spaceId, change.id, published);
  const stage = progress.data ? stageOf(progress.data) : null;

  const names = (preflight.data?.changes ?? []).map((item) => item.name || item.code);
  const watchTitle =
    names.slice(0, 2).join("、") + (names.length > 2 ? ` +${names.length - 2}` : "") || t.publish();
  useEffect(() => {
    if (published)
      watchPublication({
        spaceId,
        changeId: change.id,
        title: watchTitle,
        href: `${window.location.pathname}${window.location.search}`,
      });
  }, [published, spaceId, change.id, watchTitle]);

  const confirm = confirmState(preflight.data, mode);
  const request = confirm.mode === "request";
  const checking = preflight.isPending;

  function submit() {
    publish.mutate(
      { note: note.trim(), askAdmin: confirm.askAdmin },
      {
        onSuccess: () => void refresh(),
        onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
      },
    );
  }

  const title =
    result?.state === "blocked" ? t.blockedTitle() : request ? t.requestPublish() : t.publish();

  return (
    <Dialog open onOpenChange={(open) => !open && !publish.isPending && onClose()}>
      {syncLatest.dialog}
      <DialogContent data-testid="publish-dialog">
        <DialogHeader>
          <DialogTitle>
            {result?.state === "awaiting_approval" ? t.requestedTitle() : title}
          </DialogTitle>
          {!result && (
            <DialogDescription>
              {confirm.askAdmin
                ? t.askAdminIntro(change.changed)
                : request
                  ? t.requestIntro(change.changed)
                  : t.publishIntro(change.changed)}
            </DialogDescription>
          )}
        </DialogHeader>

        {!result && (
          <PreflightSummary
            preflight={preflight.data}
            loading={checking}
            failed={preflight.isError}
            askAdmin={confirm.askAdmin}
            onSync={syncLatest.run}
          />
        )}

        {!result && (
          <label className="grid gap-1.5 text-sm">
            <span className="text-muted-foreground">{t.noteLabel()}</span>
            <Textarea
              autoFocus
              rows={2}
              maxLength={200}
              value={note}
              placeholder={t.notePlaceholder()}
              disabled={publish.isPending}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        )}

        {result?.state === "blocked" && <BlockerList blockers={result.blockers} />}

        {result?.state === "awaiting_approval" && (
          <p className="text-sm" role="status">
            {result.needs_admin ? t.requestedAdminBody() : t.requestedBody()}
          </p>
        )}

        {(published || publish.isPending) && (
          <div className="grid gap-2">
            <StageLine stage={published ? stage : null} />
            <Progress
              value={stageProgress(published ? stage : null)}
              aria-label={t.publishing()}
              className={cn("h-1.5", stage?.kind === "failed" && "[&>div]:bg-destructive")}
            />
            {published && stage?.kind !== "live" && stage?.kind !== "failed" && (
              <p className="text-muted-foreground text-xs">{t.closableHint()}</p>
            )}
          </div>
        )}

        <DialogFooter>
          {!result ? (
            <>
              <Button variant="outline" disabled={publish.isPending} onClick={onClose}>
                {translate("common:codeRepo.cancel")}
              </Button>
              <Button disabled={publish.isPending || checking || confirm.disabled} onClick={submit}>
                {publish.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {confirm.askAdmin
                  ? t.askAdminConfirm()
                  : request
                    ? t.confirmRequest()
                    : t.confirmPublish()}
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>
              {result.state === "blocked" ? t.gotIt() : t.closeDialog()}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
