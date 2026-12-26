"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppWindow, TriangleAlert, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CodeValue } from "@/components/code-value";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { ArtifactDetail } from "@/lib/assistant.gen";
import {
  existingTarget,
  markSaved,
  publishCheck,
  savedIsBehind,
  savedReportRef,
  savePage,
} from "@/lib/assistant/save-page";
import { sp } from "@/lib/assistant/save-page-text";
import { secretWhere } from "@/lib/assistant/share";
import { useApplyStateIn } from "@/lib/code-change";
import type { LibraryItem } from "@/lib/contracts.gen";
import { newCodes } from "@/lib/new-code";
import { folderPath } from "@/lib/report-code";


export function saveBlockReason(
  spaceId: string | null | undefined,
  space: { archived?: boolean; permissions?: string[] } | undefined,
): string | null {
  if (!spaceId) return sp.noSpace();
  if (!space) return sp.noAccess();
  if (space.archived) return sp.archived();
  if (!space.permissions?.includes("reports.edit")) return sp.noPermission();
  return null;
}






export function SavePageButton({
  sessionId,
  artifact,
  onOpenReport,
}: {
  sessionId: string;
  artifact: Pick<
    ArtifactDetail,
    "id" | "kind" | "title" | "latest_version" | "saved_to" | "origin" | "secret_warning"
  >;




  onOpenReport?: (ref: { kind: "dataapp"; id: string; space?: string }, label: string) => void;
}) {
  useLocale();
  const { spaces, current } = useSpace();
  const saved = artifact.saved_to;
  const report = useQuery({
    queryKey: [
      "assistant",
      "saved-report",
      saved?.space_id,
      saved?.code,
      saved?.state,
      current?.id,
    ],
    queryFn: () => savedReportRef(saved, current?.id),
    enabled: !!onOpenReport && saved?.state === "live",
    staleTime: Infinity,
  });
  const [open, setOpen] = useState(false);

  const check = useQuery({
    queryKey: ["assistant", "publish-check", sessionId, artifact.id, artifact.latest_version],
    queryFn: () => publishCheck(sessionId, artifact.id),
    retry: false,
  });
  const spaceId = check.data?.space_id ?? null;
  const space = spaces.find((s) => s.id === spaceId);
  const reason = check.isSuccess ? saveBlockReason(spaceId, space) : null;
  const target = existingTarget(artifact);
  const update = !!target && target.spaceId === spaceId;
  const behind = savedIsBehind(artifact);
  const label = update ? sp.update() : sp.save();
  return (
    <>
      <span className="inline-flex items-center gap-1.5" title={reason ?? undefined}>
        {artifact.saved_to ? (
          <span
            className="text-muted-foreground hidden max-w-48 truncate text-xs sm:inline"
            data-slot="page-saved"
            title={behind ? sp.savedBehind(artifact.saved_to.version) : undefined}
          >
            {sp.savedAs(artifact.saved_to.name)}
            {behind ? (
              <span className="ml-1 inline-block size-1.5 rounded-full bg-amber-500" />
            ) : null}
          </span>
        ) : null}
        {onOpenReport && saved && report.data ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            title={sp.openSaved(saved.name)}
            aria-label={sp.openSaved(saved.name)}
            data-action="open-saved-report"
            onClick={() => onOpenReport(report.data!, saved.name)}
          >
            <AppWindow className="size-3.5" />
            {sp.openReport()}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant={update ? "outline" : "default"}
          className="h-7 px-2.5 text-xs"
          disabled={!check.isSuccess || reason !== null}
          aria-label={reason ? `${label}：${reason}` : label}
          data-action="save-page"
          data-blocked={reason ? "true" : undefined}
          onClick={() => setOpen(true)}
        >
          <Upload className="size-3.5" />
          {label}
        </Button>
      </span>
      {reason ? (
        <span className="sr-only" data-slot="save-blocked">
          {reason}
        </span>
      ) : null}
      {open && spaceId && !reason ? (
        <SaveDialog
          sessionId={sessionId}
          artifact={artifact}
          spaceId={spaceId}
          update={update ? target : null}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function SaveDialog({
  sessionId,
  artifact,
  spaceId,
  update,
  onClose,
}: {
  sessionId: string;
  artifact: Pick<ArtifactDetail, "id" | "title" | "latest_version" | "secret_warning">;
  spaceId: string;
  update: { code: string; name: string } | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const apply = useApplyStateIn(spaceId);
  const check = useQuery({
    queryKey: ["assistant", "publish-check", sessionId, artifact.id, "dialog"],
    queryFn: () => publishCheck(sessionId, artifact.id),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const folders = useQuery({
    queryKey: ["library-folders", spaceId],
    queryFn: () => api.get<LibraryItem[]>(`/spaces/${encodeURIComponent(spaceId)}/files/folders`),
    enabled: !update,
  });
  const [name, setName] = useState(update?.name ?? artifact.title);

  const code = useRef("");
  const [folder, setFolder] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const paths = useMemo(
    () =>
      (folders.data ?? [])
        .map((f) => folderPath(folders.data ?? [], f.id))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "zh-CN")),
    [folders.data],
  );
  const hardcoded = check.data?.hardcoded ?? [];
  const ready =
    !busy && check.isSuccess && apply.loaded && !!name.trim() && (hardcoded.length === 0 || ack);

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      if (!update && !code.current)
        code.current = (await newCodes("dataapp", [name.trim()], spaceId))[0]!;
      const target = update
        ? { code: update.code, name: name.trim(), parent: "" }
        : { code: code.current, name: name.trim(), parent: folder };
      const result = await savePage({
        spaceId,
        sessionId,
        artifactId: artifact.id,
        target,
        update: !!update,
        state: apply.state,
        draftId: apply.draftId,
      });
      if (!result.ok) {
        toast.error(sp.saveFailed(result.message));
        return;
      }
      await markSaved(sessionId, artifact.id, {
        space_id: spaceId,
        code: target.code,
        name: target.name,
        version: artifact.latest_version,
        state: result.state,
      });
      toast.success(
        result.state === "draft"
          ? sp.savedDraft(target.name)
          : update
            ? sp.updatedLive(target.name)
            : sp.savedLive(target.name),
        result.note ? { description: result.note } : undefined,
      );
      onClose();
    } catch (error) {
      toast.error(sp.saveFailed(error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy(false);

      void client.invalidateQueries({ queryKey: ["studio-reports", spaceId] });
      void client.invalidateQueries({ queryKey: ["assistant", "my-artifacts"] });
      void client.invalidateQueries({ queryKey: ["assistant", "artifact", sessionId] });
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sessionId] });
      void client.invalidateQueries({
        predicate: (query) => query.queryKey[0] === "code" && query.queryKey[2] === spaceId,
      });
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-save-dialog="page">
        <DialogHeader>
          <DialogTitle>{update ? sp.updateTitle(update.name) : sp.saveTitle()}</DialogTitle>
          <DialogDescription>
            {update ? sp.updateHint(update.name, artifact.latest_version) : sp.saveHint()}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field>
            <FieldLabel htmlFor="save-page-name">{sp.name()}</FieldLabel>
            <Input
              id="save-page-name"
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          {update ? null : (
            <>
              <Field>
                <FieldLabel>{sp.code()}</FieldLabel>
                <CodeValue code="" />
                <FieldDescription>{translate("host:m_46ad45dd9bd9")}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="save-page-folder">{sp.folder()}</FieldLabel>
                <Select
                  value={folder || "/"}
                  onValueChange={(value) => setFolder(value === "/" ? "" : value)}
                >
                  <SelectTrigger id="save-page-folder" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="/">{sp.rootFolder()}</SelectItem>
                    {paths.map((path) => (
                      <SelectItem key={path} value={path}>
                        {path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>{sp.folderHint()}</FieldDescription>
              </Field>
            </>
          )}
          {check.isPending ? (
            <p className="text-muted-foreground text-xs">{sp.checking()}</p>
          ) : hardcoded.length ? (
            <Alert variant="destructive" data-slot="save-page-hardcoded">
              <AlertTitle>{sp.hardcodedTitle(hardcoded.join("、"))}</AlertTitle>
              <AlertDescription>
                <p>{sp.hardcodedHint()}</p>
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={ack}
                    onCheckedChange={(value) => setAck(value === true)}
                    data-slot="save-page-ack"
                  />
                  {sp.hardcodedAck()}
                </label>
              </AlertDescription>
            </Alert>
          ) : null}
          {artifact.secret_warning ? (

            <Alert
              className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              data-slot="save-page-secret-warning"
            >
              <TriangleAlert />
              <AlertDescription className="text-current">
                <p className="font-medium">{sp.secretWarning()}</p>
                <p className="text-xs">
                  {sp.secretWarningWhere(secretWhere(artifact.secret_warning))}
                </p>
              </AlertDescription>
            </Alert>
          ) : null}
          <p className="text-muted-foreground text-xs">{sp.checkNote()}</p>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {sp.cancel()}
            </Button>
            <Button type="submit" disabled={!ready} data-action="save-page-confirm">
              {busy ? sp.saving() : update ? sp.update() : sp.save()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
