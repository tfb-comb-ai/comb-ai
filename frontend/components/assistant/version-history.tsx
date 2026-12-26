"use client";

import dynamic from "next/dynamic";
import { BookmarkPlus, Diff, Star, Undo2, X } from "lucide-react";
import { Eye } from "@/components/icons/animated";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { translate } from "@/i18n/runtime";
import type { ArtifactVersionOut } from "@/lib/assistant.gen";
import { fileExtension, latestOf, type ArtifactKind } from "@/lib/assistant/artifacts";
import { jumpToMessage } from "@/lib/assistant/jump";
import {
  useMarkArtifactVersion,
  useMarkFileVersion,
  useRollbackArtifact,
  useRollbackFile,
} from "@/lib/assistant/hooks";
import { t } from "@/lib/assistant/text";
import { cardChanges, groupVersions, type VersionRow } from "@/lib/assistant/version-history";
import { confirmDialog } from "@/lib/confirm";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";


const CodeDiff = dynamic(() => import("@/components/code/code-editor").then((m) => m.CodeDiff), {
  ssr: false,
});


const rangeLabel = (row: VersionRow) =>
  t.versionN(row.from === row.to ? row.to : `${row.from}–${row.to}`);

const WHO: Record<string, () => string> = {
  assistant: t.versionByAssistant,
  edit: t.versionByEdit,
  props: t.versionByProps,
  style: t.changeStyle,
  rollback: t.rollbackAction,
  import: t.importAction,
};
const whoLabel = (source: string) => (WHO[source] ?? t.versionByAssistant)();


const causeOf = (row: VersionRow) =>
  row.source === "assistant" ? row.request || row.note || t.writtenByAssistant() : row.note;


function changeLines(before: string, after: string): string[] {
  const found = cardChanges(before, after);
  const join = (names: string[]) => names.join(t.listSeparator());
  return [
    found.changed.length ? t.cardsChanged(join(found.changed)) : "",
    found.added.length ? t.cardsAdded(join(found.added)) : "",
    found.removed.length ? t.cardsRemoved(join(found.removed)) : "",
    found.other ? t.pageRest() : "",
  ].filter(Boolean);
}

function Row({
  row,
  before,
  after,
  html,
  compare,
  shown,
  readOnly,
  canRollback,
  busy,
  onPreview,
  onCompare,
  onMark,
  onSaveAs,
  onRollback,
}: {
  row: VersionRow;

  before: ArtifactVersionOut | undefined;
  after: ArtifactVersionOut;
  html: boolean;

  compare: boolean;
  shown: boolean;
  readOnly: boolean;
  canRollback: boolean;
  busy: boolean;
  onPreview: () => void;
  onCompare: () => void;
  onMark: () => void;
  onSaveAs: () => void;
  onRollback: () => void;
}) {
  const lines = useMemo(
    () => (html && before ? changeLines(before.content, after.content) : []),
    [html, before, after],
  );
  const cause = causeOf(row);
  const small = "size-7";
  return (
    <li
      className={cn("space-y-1 border-b px-3 py-2 text-sm", shown && "bg-accent/50")}
      data-slot="version-row"
      data-version={row.to}
      data-from={row.from}
      aria-current={shown || undefined}
    >
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium">{whoLabel(row.source)}</span>
        {row.actorName ? (
          <span className="text-muted-foreground truncate text-xs" data-slot="version-actor">
            {row.actorName}
          </span>
        ) : null}
        <span className="text-muted-foreground text-xs">{formatRelative(row.createdAt)}</span>
        <span className="text-muted-foreground ml-auto text-[11px]">{rangeLabel(row)}</span>
        {row.marked ? (
          <Star
            className="size-3.5 fill-current text-amber-500"
            aria-label={t.versionMarkedFilter()}
            data-slot="version-marked"
          />
        ) : null}
      </div>
      {row.name ? (
        <div data-slot="version-name">
          <p className="font-medium break-words">{row.name}</p>
          {row.remark ? (
            <p className="text-muted-foreground text-xs break-words">{row.remark}</p>
          ) : null}
        </div>
      ) : null}
      {row.present.length ? (
        <div className="text-muted-foreground text-xs" data-slot="version-present">
          {t.presentAlso(row.present.join(t.listSeparator()))}
        </div>
      ) : null}
      {cause && row.messageId && !readOnly ? (

        <button
          type="button"
          className="hover:text-primary line-clamp-3 text-left break-words underline-offset-2 hover:underline"
          title={t.versionShowMessage()}
          data-slot="version-cause"
          onClick={() => {
            if (!jumpToMessage(row.messageId!)) toast.info(t.versionMessageGone());
          }}
        >
          {cause}
        </button>
      ) : cause ? (
        <p className="line-clamp-3 break-words" data-slot="version-cause">
          {cause}
        </p>
      ) : null}
      {row.source === "assistant" && row.request && row.note ? (

        <p
          className="text-muted-foreground line-clamp-2 text-xs break-words"
          data-slot="version-note"
        >
          {row.note}
        </p>
      ) : null}
      {lines.length ? (
        <p className="text-muted-foreground text-xs" data-slot="version-cards">
          {lines.join(" · ")}
        </p>
      ) : null}
      <div className="flex items-center gap-0.5 pt-0.5">
        {compare ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={small}
            aria-label={t.versionCompareWithPrevious()}
            title={before ? t.versionCompareWithPrevious() : t.versionNoPrevious()}
            disabled={!before}
            data-action="compare"
            onClick={onCompare}
          >
            <Diff className="size-4" />
          </Button>
        ) : null}
        {!readOnly ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={small}
            aria-label={row.marked ? t.versionUnmark() : t.versionMarkThis()}
            title={row.marked ? t.versionUnmark() : t.versionMarkThis()}
            aria-pressed={row.marked}
            data-action="mark"
            onClick={onMark}
          >
            <Star className={cn("size-4", row.marked && "fill-current text-amber-500")} />
          </Button>
        ) : null}
        {!readOnly && !row.name ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={small}
            aria-label={t.saveAsVersion()}
            title={t.saveAsVersion()}
            data-action="save-as"
            onClick={onSaveAs}
          >
            <BookmarkPlus className="size-4" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={small}
          aria-label={t.versionPreviewThis()}
          title={t.versionPreviewThis()}
          data-action="preview"
          onClick={onPreview}
        >
          <Eye className="size-4" />
        </Button>
        {!readOnly && canRollback ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={small}
            aria-label={t.rollbackToThis()}
            title={t.rollbackToThis()}
            disabled={busy}
            data-action="rollback"
            onClick={onRollback}
          >
            <Undo2 className="size-4" />
          </Button>
        ) : null}
      </div>
    </li>
  );
}







export function VersionHistory({
  sessionId,
  artifact,
  shown,
  readOnly,
  onPreview,
  onRolledBack,
  onClose,
}: {
  sessionId: string | null;
  artifact: { id: string; kind: ArtifactKind; versions: ArtifactVersionOut[] };

  shown: number | undefined;
  readOnly: boolean;
  onPreview: (version: number) => void;

  onRolledBack: () => void;
  onClose: () => void;
}) {

  const office = artifact.kind === "office";
  const sessionRollback = useRollbackArtifact(sessionId);
  const sessionMark = useMarkArtifactVersion(sessionId);
  const fileRollback = useRollbackFile();
  const fileMark = useMarkFileVersion();
  const rollback = office ? fileRollback : sessionRollback;
  const mark = office ? fileMark : sessionMark;
  const [filter, setFilter] = useState<"all" | "marked">("all");
  const [savingAs, setSavingAs] = useState<number | null>(null);
  const [comparing, setComparing] = useState<{
    before: ArtifactVersionOut;
    after: ArtifactVersionOut;
  } | null>(null);
  const { versions } = artifact;
  const rows = useMemo(() => groupVersions(versions), [versions]);
  const byNumber = useMemo(() => new Map(versions.map((v) => [v.version, v])), [versions]);
  const latest = latestOf(versions);
  const visible = filter === "marked" ? rows.filter((row) => row.marked) : rows;

  const confirmRollback = async (row: VersionRow) => {
    const ok = await confirmDialog({
      title: t.rollbackConfirmTitle(row.to),
      description: t.rollbackConfirmBody(),
      confirmLabel: t.rollbackAction(),
    });
    if (!ok) return;
    rollback.mutate(
      { artifactId: artifact.id, version: row.to },
      {
        onSuccess: () => {
          toast.success(t.rolledBackTo(row.to));
          onRolledBack();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };
  const toggleMark = (row: VersionRow) => {

    const targets = row.marked
      ? versions.filter((v) => v.version >= row.from && v.version <= row.to && v.marked)
      : [byNumber.get(row.to)!];
    for (const target of targets)
      mark.mutate(
        { artifactId: artifact.id, version: target.version, marked: !row.marked },
        { onError: (error) => toast.error(error.message) },
      );
  };

  return (
    <aside
      className="flex min-h-0 w-80 max-w-[60%] shrink-0 flex-col border-l"
      aria-label={t.versionHistory()}
      data-slot="version-history"
    >
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{t.versionHistory()}</h3>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t.close()}
          title={t.close()}
          data-action="close-history"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </header>
      <div className="flex gap-1 border-b px-3 py-1.5" role="tablist">
        {(["all", "marked"] as const).map((name) => (
          <Button
            key={name}
            type="button"
            role="tab"
            aria-selected={filter === name}
            variant={filter === name ? "secondary" : "ghost"}
            size="sm"
            className="h-7 px-2 text-xs"
            data-filter={name}
            onClick={() => setFilter(name)}
          >
            {name === "all" ? t.versionRowAll() : t.versionMarkedFilter()}
          </Button>
        ))}
      </div>
      {visible.length ? (
        <ol className="min-h-0 flex-1 overflow-auto">
          {visible.map((row) => {
            const after = byNumber.get(row.to)!;
            return (
              <Row
                key={row.to}
                row={row}
                before={byNumber.get(row.from - 1)}
                after={after}
                html={artifact.kind === "html"}
                compare={artifact.kind !== "office"}
                shown={shown !== undefined && shown >= row.from && shown <= row.to}
                readOnly={readOnly}

                canRollback={latest?.content !== after.content}
                busy={rollback.isPending}
                onPreview={() => onPreview(row.to)}
                onCompare={() => {
                  const before = byNumber.get(row.from - 1);
                  if (before) setComparing({ before, after });
                }}
                onMark={() => toggleMark(row)}
                onSaveAs={() => setSavingAs(row.to)}
                onRollback={() => void confirmRollback(row)}
              />
            );
          })}
        </ol>
      ) : (
        <p className="text-muted-foreground p-3 text-sm">{t.noMarkedVersions()}</p>
      )}
      {savingAs !== null ? (
        <SaveVersionDialog
          sessionId={sessionId}
          artifact={artifact}
          version={savingAs}
          onClose={() => setSavingAs(null)}
        />
      ) : null}
      <Dialog open={comparing !== null} onOpenChange={(open) => !open && setComparing(null)}>
        <DialogContent className="max-w-[95vw] sm:max-w-[90vw]">
          <DialogHeader>
            <DialogTitle>
              {comparing
                ? t.versionCompareTitle(comparing.before.version, comparing.after.version)
                : ""}
            </DialogTitle>
            <DialogDescription className="sr-only">{t.versionCompare()}</DialogDescription>
          </DialogHeader>
          {comparing ? (
            <div className="overflow-hidden rounded-md border" data-slot="version-compare">
              <CodeDiff
                path={`page.${fileExtension(artifact.kind)}`}
                original={comparing.before.content}
                modified={comparing.after.content}
                label={t.versionCompare()}
                maxHeight="70dvh"
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </aside>
  );
}





export function OldVersionBar({ createdAt, onBack }: { createdAt: string; onBack: () => void }) {
  return (
    <div
      className="flex items-center gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs"
      data-slot="old-version-bar"
    >
      <span className="min-w-0 flex-1 truncate">
        {t.viewingOldVersion(formatRelative(createdAt))}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-6 px-2 text-xs"
        data-action="back-to-latest"
        onClick={onBack}
      >
        {t.backToLatest()}
      </Button>
    </div>
  );
}






export function SaveVersionDialog({
  sessionId,
  artifact,
  version,
  onClose,
}: {
  sessionId: string | null;
  artifact: { id: string; kind: ArtifactKind };
  version: number;
  onClose: () => void;
}) {
  const office = artifact.kind === "office";
  const sessionMark = useMarkArtifactVersion(sessionId);
  const fileMark = useMarkFileVersion();
  const mark = office ? fileMark : sessionMark;
  const [name, setName] = useState("");
  const [remark, setRemark] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-save-version="">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const named = name.trim();
            if (!named || mark.isPending) return;
            mark.mutate(
              {
                artifactId: artifact.id,
                version,
                marked: true,
                name: named,
                remark: remark.trim(),
              },
              {
                onSuccess: () => {
                  toast.success(t.savedAsNamedVersion(named));
                  onClose();
                },
                onError: (error) => toast.error(error.message),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.saveAsVersion()}</DialogTitle>
            <DialogDescription>{t.saveAsVersionHint()}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="version-name">{t.versionNameLabel()}</Label>
            <Input
              id="version-name"
              value={name}
              maxLength={80}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="version-remark">{t.versionRemarkLabel()}</Label>
            <Textarea
              id="version-remark"
              value={remark}
              maxLength={200}
              rows={2}
              onChange={(event) => setRemark(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {translate("common:cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!name.trim() || mark.isPending}
              data-action="save-version"
            >
              {translate("common:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
