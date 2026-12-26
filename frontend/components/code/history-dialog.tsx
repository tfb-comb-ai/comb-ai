"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { CodeDiff } from "@/components/code/code-editor";
import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { FailureDetails } from "@/components/code/failure-issues";
import { PublishDialog } from "@/components/code/publish-dialog";
import { useSpace } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserRef } from "@/components/user-ref";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import {
  activityStatus,
  activitySummary,
  activityText,
  canUndoApply,
  diffTargets,
  type DiffTarget,
  itemCommit,
  useActivity,
  waitingBehind,
  type ActivityFilter,
  type ActivityStatus,
} from "@/lib/activity";
import { undoApply } from "@/lib/apply-flow";
import {
  fetchResourceAt,
  toDraftRef,
  useCodeChange,
  useCodeRepo,
  type CodeResourceKind,
  type DraftRef,
} from "@/lib/code-change";
import { definitionYaml } from "@/lib/code-diff";
import { publishMode } from "@/lib/code-repo";
import { confirmDialog } from "@/lib/confirm";
import type {
  CodeActivityItem,
  CodePublishRecord,
  CodeResourceDocument,
} from "@/lib/contracts.gen";
import { t } from "@/lib/draft-text";
import { formatRelative } from "@/lib/format";
import { canRestore, useRestore } from "@/lib/publish-history";
import { cn } from "@/lib/utils";

const REPORT_KINDS = new Set(["chart", "dashboard", "dataapp", "graphic", "perspective"]);

const STATUS_LABELS: Record<ActivityStatus, () => string> = {
  applied: () => activityText.applied(),
  queued: () => activityText.queued(),
  compiling: () => activityText.compiling(),
  switching: () => activityText.switching(),
  live: () => t.statusLive(),
  deploying: () => t.statusDeploying(),
  waiting: () => t.statusWaiting(),
  failed: () => t.statusFailed(),
};

type Target = DiffTarget;


const htmlOf = (definition: unknown): string =>
  (definition as { config?: { html?: string } } | null | undefined)?.config?.html ?? "";


const versionsQuery = ({ spaceId, kind, code }: Target, sha: string) => ({
  queryKey: ["code", "resource-versions", spaceId, kind, code, sha],
  queryFn: async ({ signal }: { signal?: AbortSignal }) => {
    const [before, after] = await Promise.all([
      fetchResourceAt(spaceId, kind, code, sha, true, signal),
      fetchResourceAt(spaceId, kind, code, sha, false, signal),
    ]);
    return { before, after };
  },
  staleTime: Infinity,
});


function ItemDiff({ target, sha }: { target: Target; sha: string }) {
  const versions = useQuery(versionsQuery(target, sha));
  if (versions.isPending)
    return <Loader2 className="text-muted-foreground mx-auto size-4 animate-spin" aria-hidden />;
  if (versions.isError)
    return (
      <p className="text-destructive text-xs" role="alert">
        {versions.error.message}
      </p>
    );
  const { before, after } = versions.data;
  return (
    <div className="grid gap-1" data-testid="history-diff">
      {(!before || !after) && (
        <Badge variant="outline" className="w-fit font-normal">
          {!before ? activityText.created() : activityText.deleted()}
        </Badge>
      )}
      {target.kind === "dataapp" ? (
        <CodeDiff
          path="index.html"
          original={before ? htmlOf(before.definition) : ""}
          modified={after ? htmlOf(after.definition) : ""}
          label={activityText.showChanges()}
          maxHeight="320px"
        />
      ) : (
        <CodeDiff
          path={`${target.code}.yaml`}
          original={definitionYaml(before?.definition ?? undefined)}
          modified={definitionYaml(after?.definition ?? undefined)}
          label={activityText.showChanges()}
          maxHeight="320px"
        />
      )}
    </div>
  );
}

function Row({
  spaceId,
  item,
  restorable,
  busy,
  onUndoPublish,
  onUndoApply,
  target,
  onRestore,
  onPreview,
}: {
  spaceId: string;
  item: CodeActivityItem;
  restorable: boolean;
  busy: boolean;
  onUndoPublish: () => void;
  onUndoApply: () => void;

  target: Target | null;

  onRestore?: (sha: string) => void;

  onPreview?: (sha: string) => void;
}) {
  const [showing, setShowing] = useState(false);
  const targets = diffTargets(spaceId, item, target);
  const sha = targets.length > 0 ? itemCommit(item) : null;
  const status = activityStatus(item);
  const { names, more } = activitySummary(item);
  const { current } = useSpace();
  const publish = item.publish;
  const approver = publish && publish.merged_by !== publish.created_by ? publish : null;

  const [approvedBefore, approvedAfter] = t.approvedBy("\u0001").split("\u0001");
  const space = {
    space: spaceId,
    spacePerms: current?.id === spaceId ? current.permissions : undefined,
  };
  const failed = status === "failed";
  const behind = waitingBehind(item);
  return (
    <li
      className="grid gap-1 rounded-md border p-2.5 text-sm"
      data-testid="history-row"
      data-type={item.type}
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium" title={item.title}>
          {item.title}
        </span>
        <Badge variant="outline" className="text-muted-foreground font-normal">
          {item.type === "apply" ? activityText.typeApply() : activityText.typePublish()}
        </Badge>
        <Badge
          variant={failed ? "destructive" : "secondary"}
          data-status={status}
          className={cn(
            (status === "live" || status === "applied") && "text-emerald-600 dark:text-emerald-400",
          )}
        >
          {item.type === "apply" && failed ? activityText.notApplied() : STATUS_LABELS[status]()}
        </Badge>
      </div>
      <p className="text-muted-foreground text-xs">
        <UserRef id={item.created_by} name={item.created_by_name} {...space} />
        {approver && (
          <>
            {" · "}
            {approvedBefore}
            <UserRef id={approver.merged_by} name={approver.merged_by_name} {...space} />
            {approvedAfter}
          </>
        )}{" "}
        · {formatRelative(item.at)}
      </p>
      {names.length > 0 && (
        <p className="text-muted-foreground truncate text-xs">
          {names.join("、")}
          {more > 0 ? ` · ${t.changesMore(more)}` : ""}
        </p>
      )}
      {behind && (
        <p className="text-muted-foreground text-xs" data-testid="history-behind">
          {behind}
        </p>
      )}
      {item.type === "apply" && failed && item.apply?.error && (
        <div className="flex items-start gap-1">
          <p className="text-destructive line-clamp-3 min-w-0 text-xs break-words">
            {item.apply.error}
          </p>
          <FailureDetails
            error={item.apply.error}
            issues={item.apply.issues}
            className="shrink-0"
          />
        </div>
      )}
      {restorable && item.type === "publish" && item.changed_total > 0 && (
        <div>
          <Button size="xs" variant="ghost" disabled={busy} onClick={onUndoPublish}>
            {t.undoPublish()}
          </Button>
        </div>
      )}
      {restorable && canUndoApply(item) && (
        <div>
          <Button size="xs" variant="ghost" disabled={busy} onClick={onUndoApply}>
            {activityText.undoApply()}
          </Button>
        </div>
      )}
      {sha && (
        <div className="flex flex-wrap gap-1">
          <Button size="xs" variant="ghost" onClick={() => setShowing((on) => !on)}>
            {showing ? activityText.hideChanges() : activityText.showChanges()}
          </Button>
          {onPreview && (
            <Button size="xs" variant="ghost" onClick={() => onPreview(sha)}>
              {translate("host:m_848a8fc60f80")}
            </Button>
          )}
          {onRestore && target && (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => onRestore(sha)}>
              {activityText.restoreVersion()}
            </Button>
          )}
        </div>
      )}
      {showing &&
        sha &&
        targets.map((one) => (
          <div key={`${one.kind}:${one.code}`} className="grid gap-1">
            {!target && (
              <p className="text-xs font-medium" data-testid="history-diff-name">
                {one.name}
              </p>
            )}
            <ItemDiff target={one} sha={sha} />
          </div>
        ))}
    </li>
  );
}








export function HistoryDialog({
  onClose,
  resource = null,
  onRestore,
}: {
  onClose: () => void;
  resource?: (NonNullable<ActivityFilter> & { name: string }) | null;

  onRestore?: (document: CodeResourceDocument) => void;
}) {
  useLocale();
  const { current } = useSpace();
  const spaceId = current?.id ?? "";
  const filter = resource ? { kind: resource.kind, code: resource.code } : null;
  const history = useActivity(spaceId, filter, true);
  const restore = useRestore(spaceId);
  const cache = useQueryClient();
  const [reverting, setReverting] = useState(false);
  const { refresh } = useCodeChange();
  const { repo } = useCodeRepo();
  const [publishing, setPublishing] = useState<{ change: DraftRef; note: string } | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const items = history.data?.pages.flat() ?? [];
  const restorable = canRestore(current?.permissions);
  const target: Target | null = resource
    ? { spaceId, kind: resource.kind as CodeResourceKind, code: resource.code }
    : null;

  async function restoreVersion(sha: string) {
    if (!target || !onRestore) return;
    try {
      const { after } = await cache.fetchQuery(versionsQuery(target, sha));
      if (!after) {

        toast.info(activityText.deleted());
        return;
      }
      onRestore(after);
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  async function undo(record: CodePublishRecord) {
    const ok = await confirmDialog({
      title: t.undoTitle(),
      description: t.undoBody(),
      confirmLabel: t.undoConfirm(),
      cancelLabel: translate("common:codeRepo.cancel"),
    });
    if (!ok) return;
    try {
      const result = await restore.mutateAsync(record.id);
      await refresh();
      if (result.skipped.length > 0) toast.warning(t.undoSkipped(result.skipped.length));
      setPublishing({
        change: toDraftRef(result.draft, t.draftTitle())!,
        note: t.undoNote(record.title),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  async function undoThisApply(item: CodeActivityItem) {
    const ok = await confirmDialog({
      title: activityText.undoApplyTitle(),
      description: activityText.undoApplyBody(),
      confirmLabel: t.undoConfirm(),
      cancelLabel: translate("common:codeRepo.cancel"),
    });
    if (!ok) return;
    setReverting(true);
    try {
      if (!(await undoApply(spaceId, item.id))) return;
      await Promise.all([
        refresh(),
        cache.invalidateQueries({ queryKey: ["code", "activity", spaceId] }),
        cache.invalidateQueries({ queryKey: ["library", spaceId] }),
        cache.invalidateQueries({ queryKey: ["report-file", spaceId] }),
      ]);
    } finally {
      setReverting(false);
    }
  }

  if (previewing && target)
    return (
      <VersionPreview
        target={target}
        sha={previewing}
        onBack={() => setPreviewing(null)}
        onRestore={onRestore ? () => void restoreVersion(previewing) : undefined}
      />
    );
  if (publishing)
    return (
      <PublishDialog
        change={publishing.change}
        mode={publishMode(repo)}
        initialNote={publishing.note}
        onClose={onClose}
      />
    );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="history-dialog" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{activityText.title()}</DialogTitle>
          <DialogDescription>{resource ? resource.name : current?.name}</DialogDescription>
        </DialogHeader>
        {history.isPending ? (
          <Loader2 className="text-muted-foreground mx-auto size-5 animate-spin" aria-hidden />
        ) : history.isError ? (
          <p className="text-destructive text-sm" role="alert">
            {t.historyNoAccess()}
          </p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground text-sm" role="status">
            {!resource
              ? activityText.empty()
              : REPORT_KINDS.has(resource.kind)
                ? activityText.emptyFor()
                : activityText.emptyResource()}
          </p>
        ) : (
          <ul className="grid max-h-[60vh] gap-1.5 overflow-y-auto" data-testid="history-list">
            {items.map((item) => (
              <Row
                key={`${item.type}:${item.id}`}
                spaceId={spaceId}
                item={item}
                restorable={restorable}
                busy={restore.isPending || reverting}
                onUndoPublish={() => item.publish && void undo(item.publish)}
                onUndoApply={() => void undoThisApply(item)}
                target={target}
                onRestore={onRestore ? (sha) => void restoreVersion(sha) : undefined}
                onPreview={target?.kind === "dataapp" ? setPreviewing : undefined}
              />
            ))}
            {history.hasNextPage && (
              <li>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={history.isFetchingNextPage}
                  onClick={() => void history.fetchNextPage()}
                >
                  {t.historyMore()}
                </Button>
              </li>
            )}
          </ul>
        )}
        <DialogFooter>
          <Button onClick={onClose}>{t.closeDialog()}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function VersionPreview({
  target,
  sha,
  onBack,
  onRestore,
}: {
  target: Target;
  sha: string;
  onBack: () => void;
  onRestore?: () => void;
}) {
  useLocale();
  const versions = useQuery(versionsQuery(target, sha));
  const after = versions.data?.after;
  return (
    <Dialog open onOpenChange={(open) => !open && onBack()}>
      <DialogContent
        data-testid="history-version-preview"
        className="flex h-[85vh] flex-col sm:max-w-6xl"
      >
        <DialogHeader>
          <DialogTitle>{translate("host:m_90e33c11d95f")}</DialogTitle>
          <DialogDescription className="font-mono text-xs">{sha.slice(0, 12)}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded border">
          {versions.isPending ? (
            <Loader2 className="text-muted-foreground m-auto size-5 animate-spin" aria-hidden />
          ) : versions.isError ? (
            <p className="text-destructive m-4 text-sm" role="alert">
              {versions.error.message}
            </p>
          ) : !after ? (
            <p className="text-muted-foreground m-4 text-sm">{activityText.deleted()}</p>
          ) : (
            <DataAppViewer html={htmlOf(after.definition)} />
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onBack}>
            {translate("host:m_76accb3cb95e")}
          </Button>
          {onRestore && after && (
            <Button onClick={onRestore}>{activityText.restoreVersion()}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
