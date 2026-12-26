"use client";

import { PencilLine, TriangleAlert, Undo2, Users } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PublishDialog } from "@/components/code/publish-dialog";
import { useSpace } from "@/components/space-provider";
import { useSyncLatest } from "@/components/code/sync-dialog";
import { Badge } from "@/components/ui/badge";
import { UserRef } from "@/components/user-ref";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useCodeChange, useCodeRepo, type DraftRef } from "@/lib/code-change";
import { publishMode } from "@/lib/code-repo";
import { confirmDialog } from "@/lib/confirm";
import {
  describeOthers,
  useOtherTabs,
  usePresence,
  type PresenceResource,
} from "@/lib/code-presence";
import { staleSummary, useStaleness } from "@/lib/code-sync";
import { t } from "@/lib/draft-text";
import {
  readSeenAt,
  usePublishResults,
  unseenResults,
  useWithdraw,
  writeSeenAt,
} from "@/lib/publish-requests";
import { cn } from "@/lib/utils";


export function Tip({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="flex-col items-start">{label}</TooltipContent>
    </Tooltip>
  );
}






export function DraftBar({
  className,
  resource,
}: {
  className?: string;

  resource?: PresenceResource;
}) {
  useLocale();
  const { spaceId, current, ready, discard, refresh } = useCodeChange();
  const { current: space } = useSpace();
  const { repo, canEdit, isLoading } = useCodeRepo();

  const [publishing, setPublishing] = useState<DraftRef | null>(null);
  const mode = publishMode(repo);
  const withdraw = useWithdraw(spaceId);

  const staleness = useStaleness(spaceId, current?.id, ready && canEdit && !!current);
  const syncLatest = useSyncLatest(current?.id);
  const stale = staleSummary(staleness.data?.stale);


  const presence = usePresence(spaceId, resource ?? null, ready && canEdit);
  const others = describeOthers(presence.others);
  const otherTabs = useOtherTabs(resource ? `${resource.kind}:${resource.code}` : null);
  const results = usePublishResults(spaceId, ready && canEdit);
  useEffect(() => {
    const fresh = unseenResults(results.data ?? [], readSeenAt(spaceId));
    if (!fresh.length) return;
    writeSeenAt(spaceId, fresh[0].merged_at);
    for (const item of fresh)
      toast.success(t.requestApproved(item.merged_by_name, item.title), { id: item.id });
  }, [results.data, spaceId]);

  if (!ready || isLoading) return null;
  if (!canEdit)
    return (
      <p role="status" className={cn("text-muted-foreground text-xs", className)}>
        {translate("common:codeRepo.change.readOnly")}
      </p>
    );

  async function drop() {
    const ok = await confirmDialog({
      title: t.discardTitle(),
      description: t.discardBody(),
      confirmLabel: t.discardDraft(),
      cancelLabel: t.keepEditing(),
      destructive: true,
    });
    if (!ok) return;
    try {
      await discard();
      toast.success(t.draftDiscarded());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  async function takeBack() {
    if (!current) return;
    try {
      await withdraw.mutateAsync(current.id);
      await refresh();
      toast.success(t.withdrawn());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }


  const presenceNotes =
    others || otherTabs > 0 ? (
      <>
        {others && (
          <span
            role="status"
            data-testid="draft-presence"
            title={t.presenceOthers(others.names.join("、"), others.ago)}
            className="text-muted-foreground inline-flex max-w-[28ch] shrink-0 items-center gap-1"
          >
            <Users className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{t.presenceShort(others.names.join("、"))}</span>
          </span>
        )}
        {otherTabs > 0 && (
          <span
            role="status"
            data-testid="draft-other-tab"
            title={t.presenceOtherTab()}
            className="inline-flex shrink-0 items-center gap-1 text-amber-600 dark:text-amber-400"
          >
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            {t.presenceOtherTabShort()}
          </span>
        )}
      </>
    ) : null;

  const staleTitle = t.staleBanner(
    staleness.data?.stale.length ?? 0,
    stale.names.join("、") + (stale.more > 0 ? ` ${t.staleBannerMore(stale.more)}` : ""),
  );


  const [returnedBefore, returnedAfter] = t
    .returnedBy(current?.returned?.comment ?? "", "\u0001")
    .split("\u0001");


  const bar = current && (
    <div
      className={cn("flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs", className)}
      data-testid="draft-bar"
    >

      <Tip
        label={
          <>
            <span>{current.changed > 0 ? t.draftChanged(current.changed) : t.draftEmpty()}</span>
            <span className="opacity-80">{t.draftHint()}</span>
          </>
        }
      >
        <span
          role="status"
          tabIndex={0}
          data-testid="draft-status"
          aria-label={current.changed > 0 ? t.draftChanged(current.changed) : t.draftEmpty()}
          className="text-muted-foreground relative inline-flex size-7 shrink-0 items-center justify-center"
        >
          <PencilLine className="size-4" aria-hidden />
          {current.changed > 0 && (
            <span className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 text-[10px] leading-none">
              {current.changed > 99 ? "99+" : current.changed}
            </span>
          )}
        </span>
      </Tip>
      {current.status === "review" && (
        <Badge variant="secondary" title={t.awaitingHint()}>
          {t.awaitingApproval()}
        </Badge>
      )}

      <Tip label={t.publishTip()}>
        <span className="inline-flex">
          <Button size="sm" disabled={current.changed === 0} onClick={() => setPublishing(current)}>
            {mode === "request" ? t.requestPublish() : t.publish()}
          </Button>
        </span>
      </Tip>
      {current.status === "review" && (
        <Button
          size="xs"
          variant="outline"
          disabled={withdraw.isPending}
          onClick={() => void takeBack()}
        >
          {t.withdrawRequest()}
        </Button>
      )}
      <Tip label={t.discardDraft()}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t.discardDraft()}
          onClick={() => void drop()}
        >
          <Undo2 />
        </Button>
      </Tip>
      {stale.names.length > 0 && (
        <Button
          size="xs"
          variant="outline"
          data-testid="draft-stale"
          title={staleTitle}
          disabled={syncLatest.pending}
          onClick={syncLatest.run}
        >
          <RefreshCw className="size-3 text-amber-600 dark:text-amber-400" aria-hidden />
          {t.syncLatest()}
        </Button>
      )}
      {presenceNotes}
      {current.returned && (
        <span
          role="status"
          data-testid="draft-returned"
          title={t.returnedBy(current.returned.comment, current.returned.by_name)}
          className="text-destructive max-w-[36ch] truncate"
        >
          {returnedBefore}
          <UserRef
            id={current.returned.by}
            name={current.returned.by_name}
            space={spaceId}
            spacePerms={space?.permissions}
          />
          {returnedAfter}
        </span>
      )}
    </div>
  );

  return (
    <>
      {bar}
      {!current && presenceNotes && (
        <div className={cn("flex flex-wrap items-center gap-x-2 text-xs", className)}>
          {presenceNotes}
        </div>
      )}
      {syncLatest.dialog}
      {publishing && (
        <PublishDialog change={publishing} mode={mode} onClose={() => setPublishing(null)} />
      )}
    </>
  );
}
