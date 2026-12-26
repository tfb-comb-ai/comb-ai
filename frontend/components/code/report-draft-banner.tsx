"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { applyText } from "@/lib/apply-flow";
import { discardFromDraft } from "@/lib/code-apply";
import { useCodeChange } from "@/lib/code-change";
import { confirmDialog } from "@/lib/confirm";
import type { CodeResource } from "@/lib/contracts.gen";


const MANIFESTS_BY_KIND: Record<string, string> = {
  chart: "chart.yaml",
  dashboard: "dashboard.yaml",
  dataapp: "dataapp.yaml",
  graphic: "graphic.yaml",
  perspective: "perspective.yaml",
};






export function ReportDraftBanner({ resource }: { resource: CodeResource }) {
  useLocale();
  const change = useCodeChange();
  const [busy, setBusy] = useState(false);
  if (!change.apply.ready || !change.apply.inDraft.has(`${resource.kind}:${resource.code}`))
    return null;

  async function backToLive() {
    const ok = await confirmDialog({
      title: applyText.backToLive(),
      confirmLabel: applyText.backToLive(),
      cancelLabel: applyText.cancel(),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await discardFromDraft(change.spaceId, resource.kind, resource.code);
      await change.refresh();
      toast.success(applyText.backToLiveDone());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const manifest = MANIFESTS_BY_KIND[resource.kind];
  const file = manifest ? `${resource.directory ? `${resource.directory}/` : ""}${manifest}` : "";
  return (
    <div
      role="status"
      data-testid="report-draft-banner"
      className="flex flex-wrap items-center gap-2 border-b bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <span className="min-w-0 flex-1">{applyText.inDraftBanner()}</span>
      {file && (
        <Link
          className="underline underline-offset-2"
          href={`/code?file=${encodeURIComponent(file)}`}
        >
          {applyText.seeDiff()}
        </Link>
      )}
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void backToLive()}>
        {applyText.backToLive()}
      </Button>
    </div>
  );
}
