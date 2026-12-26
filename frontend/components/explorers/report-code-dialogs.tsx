"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { ApiError } from "@/lib/api";
import { ApplyCancelled } from "@/lib/apply-flow";
import { useCodeChange } from "@/lib/code-change";
import type { CodeResource } from "@/lib/contracts.gen";
import { deleteReport, renameReport } from "@/lib/report-code";





function useChangeAction(onClose: () => void) {
  const change = useCodeChange();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<string | null>, done: (title: string) => string) {
    setBusy(true);
    setError("");
    try {

      const title = await action();
      if (title !== null) toast.success(done(title));
      onClose();
    } catch (e) {
      if (e instanceof ApplyCancelled) return;
      setError(e instanceof Error ? e.message : translate("host:m_0c3b4cf7aa25"));

      if (e instanceof ApiError && e.status === 409) void change.refresh();
    } finally {
      setBusy(false);
    }
  }
  return { change, busy, error, run };
}

export function RenameReportDialog({
  resource,
  onClose,
}: {
  resource: CodeResource;
  onClose: () => void;
}) {
  useLocale();
  const [name, setName] = useState(resource.name);
  const { change, busy, error, run } = useChangeAction(onClose);
  const submit = () =>
    run(
      () => renameReport(change, resource, name.trim()),
      (title) => translate("common:codeRepo.change.saved", { title }),
    );
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate("host:m_0d0cbac2eee5")}</DialogTitle>
          <DialogDescription>{translate("common:codeRepo.reports.saveNote")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor="report-name">{translate("host:m_d44e9b3d3b31")}</Label>
          <Input
            id="report-name"
            value={name}
            maxLength={200}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && name.trim() && !busy) void submit();
            }}
          />
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button disabled={busy || !name.trim()} onClick={() => void submit()}>
            {busy ? translate("host:m_574ec7517de1") : translate("host:m_fac2a67ad878")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteReportDialog({
  resource,
  onClose,
}: {
  resource: CodeResource;
  onClose: () => void;
}) {
  useLocale();
  const { change, busy, error, run } = useChangeAction(onClose);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate("common:codeRepo.reports.deleteTitle", { name: resource.name })}
          </DialogTitle>
          <DialogDescription>{translate("common:codeRepo.reports.deleteBody")}</DialogDescription>
        </DialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() =>
              void run(
                () => deleteReport(change, resource),
                (title) => translate("common:codeRepo.reports.deleted", { title }),
              )
            }
          >
            {busy
              ? translate("host:m_4fd4f40094d4")
              : translate("common:codeRepo.reports.deleteAction")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
