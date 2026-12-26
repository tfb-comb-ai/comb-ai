"use client";





import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { useNewCode } from "@/lib/new-code";
import { CodeValue } from "@/components/code-value";
import { ApplyProgress } from "@/components/code/apply-progress";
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
import { useLocale } from "@/i18n/provider";
import { api } from "@/lib/api";
import { applyText } from "@/lib/apply-flow";
import { applyErrorOf, newApplyKey } from "@/lib/code-apply";
import { invalidateSpaceReports } from "@/lib/code-change";
import { codeApi } from "@/lib/code-repo";
import type { CodeApplyRecord, CodeCopyCheck, CodeCopyRequest } from "@/lib/contracts.gen";
import { copyText as t } from "@/lib/copy-text";
import { kindLabel } from "@/lib/problems";
import { modelApplyText } from "@/lib/model-apply-text";

export function CopyDialog({
  spaceId,
  kind,
  code,
  name,
  onClose,
  request = false,
}: {
  spaceId: string;
  kind: "model" | "dataset";
  code: string;
  name: string;
  onClose: () => void;

  request?: boolean;
}) {
  useLocale();
  const client = useQueryClient();

  const newCode = useNewCode(kind);
  const [to, setTo] = useState("");
  const [withDatasets, setWithDatasets] = useState(false);
  const [withReports, setWithReports] = useState(false);
  const [check, setCheck] = useState<CodeCopyCheck | null>(null);
  const [record, setRecord] = useState<CodeApplyRecord | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useRef(newApplyKey());
  const body = (to: string): CodeCopyRequest => ({
    kind,
    code,
    to,
    with_datasets: kind === "model" && withDatasets,
    with_reports: kind === "model" && withReports,
    note: "",
  });
  const reset = () => {
    setCheck(null);
    setError("");
  };

  async function runCheck() {
    setBusy(true);
    setError("");
    try {
      const fresh = await newCode.get(name || code, spaceId);
      setTo(fresh);
      setCheck(await api.post<CodeCopyCheck>(codeApi(spaceId, "/copy/check"), body(fresh)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function runCopy() {
    if (!check) return;
    setBusy(true);
    setError("");
    try {
      const queued = await api.post<CodeApplyRecord>(
        codeApi(spaceId, request ? "/copy/request" : "/copy"),
        { ...body(to), idempotency_key: key.current, check_id: check.check_id },
      );
      if (request) {
        toast.success(modelApplyText.submitted());
        return onClose();
      }
      setRecord(queued);
      toast.success(t.queued());
    } catch (e) {
      const known = applyErrorOf(e);
      const fresh = known?.params.check as CodeCopyCheck | undefined;
      if (fresh) setCheck(fresh);
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="copy-dialog">
        <DialogHeader>
          <DialogTitle>{t.title(name || code)}</DialogTitle>
          <DialogDescription>{t.intro()}</DialogDescription>
        </DialogHeader>
        {record ? (
          <ApplyProgress
            spaceId={spaceId}
            record={record}
            onDone={() => void invalidateSpaceReports(client, spaceId)}
          />
        ) : (
          <div className="grid gap-3 text-sm">
            <div className="grid gap-1">
              <Label>{t.code()}</Label>
              <CodeValue id="copy-to" code={to} />
            </div>
            {kind === "model" && (
              <>
                <Label className="flex items-center gap-2 font-normal">
                  <Checkbox
                    checked={withDatasets}
                    onCheckedChange={(v) => {
                      setWithDatasets(v === true);
                      reset();
                    }}
                    data-testid="copy-with-datasets"
                  />
                  {t.withDatasets()}
                </Label>
                <Label className="flex items-center gap-2 font-normal">
                  <Checkbox
                    checked={withReports}
                    onCheckedChange={(v) => {
                      setWithReports(v === true);
                      reset();
                    }}
                    data-testid="copy-with-reports"
                  />
                  {t.withReports()}
                </Label>
              </>
            )}
            {check && (
              <div className="grid gap-2" data-testid="copy-check">
                {check.blockers.map((b) => (
                  <Alert key={b.kind + b.message} variant="destructive" data-testid="copy-blocker">
                    <AlertDescription>{b.message}</AlertDescription>
                  </Alert>
                ))}
                <p className="font-medium">{t.willCopy()}</p>
                <ul className="grid max-h-40 gap-1 overflow-auto text-xs">
                  {check.copies.map((c) => (
                    <li
                      key={`${c.kind}:${c.code}`}
                      className="rounded border px-2 py-1"
                      data-testid="copy-item"
                    >
                      {kindLabel(c.kind)} · {c.code} → <span className="font-medium">{c.to}</span>
                    </li>
                  ))}
                </ul>
                {(check.copied_tables ?? []).length > 0 && (
                  <p className="text-muted-foreground text-xs">
                    {t.copiedTables((check.copied_tables ?? []).join("、"))}
                  </p>
                )}
                {(check.shared_datasets ?? []).length > 0 && (
                  <p className="text-warning-foreground text-xs" data-testid="copy-shared">
                    {t.shared((check.shared_datasets ?? []).join("、"))}
                  </p>
                )}
              </div>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {applyText.cancel()}
          </Button>
          {!record &&
            (check ? (
              <Button
                onClick={() => void runCopy()}
                disabled={
                  busy || check.blockers.some((b) => !(request && b.kind === "needs_admin"))
                }
                data-testid="copy-submit"
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                {request ? modelApplyText.submitRequest() : t.copy()}
              </Button>
            ) : (
              <Button
                onClick={() => void runCheck()}
                disabled={busy}
                data-testid="copy-check-button"
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                {busy ? t.checking() : t.check()}
              </Button>
            ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
