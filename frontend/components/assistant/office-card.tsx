"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, FileText, Loader2, Presentation, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useAssistantActions, useAssistantIndex } from "@/components/assistant/assistant-context";
import { CARD, CARD_QUIET, CARD_WAITING } from "@/components/assistant/card-shell";
import { UnclearNotice } from "@/components/assistant/unclear-notice";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { t as editText } from "@/lib/assistant/edit-text";
import { useArtifact } from "@/lib/assistant/hooks";
import { cardPhase, itemPhrase } from "@/lib/assistant/proposal-view";
import { receiptText, type Receipt, type ReceiptItem } from "@/lib/assistant/receipt";
import type { UiPart } from "@/lib/assistant/tool-groups";
import type { OfficeExecOut } from "@/lib/assistant.gen";
import {
  evaluate,
  executeOnServer,
  impactNotice,
  serverExecution,
  undoApplied,
  type DiffBlock,
  type OfficeImpact,
  type Verdict,
} from "@/lib/office/ai/apply";
import type { OfficeProposal } from "@/lib/office/ai/ops";
import { officeProposalKey, officeProposalOf } from "@/lib/office/ai/ops";
import { LiveOfficeHeld, liveOffice } from "@/lib/office-live";
import { refetchFile } from "@/lib/office/api";
import { ait, opLabel } from "@/lib/office/ai/text";
import { ot } from "@/lib/office/text";
import { cn } from "@/lib/utils";

const ICONS = { xlsx: FileSpreadsheet, docx: FileText, pptx: Presentation, md: FileText } as const;
const SHOW_ROWS = 30;


function Blocks({ blocks }: { blocks: DiffBlock[] }) {
  return (
    <div className="space-y-2" data-slot="office-diff">
      {blocks.map((block, i) => (
        <div key={i} className="space-y-1">
          <p className="text-muted-foreground text-xs">
            {opLabel(block.op)} <code className="text-foreground">{block.where}</code>
          </p>
          {block.rows.length ? (
            <table className="w-full table-fixed border-collapse text-xs">
              <tbody>
                {block.rows.slice(0, SHOW_ROWS).map((row, j) => (
                  <tr key={j} className="border-t align-top" data-slot="office-diff-row">
                    {row.where ? (
                      <td className="text-muted-foreground w-14 py-0.5 pr-1 font-mono">
                        {row.where}
                      </td>
                    ) : null}
                    <td className="bg-red-50 px-1 py-0.5 break-words whitespace-pre-wrap text-red-900 dark:bg-red-950/40 dark:text-red-200">
                      {row.before === "" ? <span className="opacity-50">—</span> : row.before}
                    </td>
                    <td className="bg-green-50 px-1 py-0.5 break-words whitespace-pre-wrap text-green-900 dark:bg-green-950/40 dark:text-green-200">
                      {row.after === "" ? <span className="opacity-50">—</span> : row.after}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {block.rows.length > SHOW_ROWS || block.more ? (
            <p className="text-muted-foreground text-xs">
              {ait.moreCells(block.rows.length - SHOW_ROWS + (block.more ?? 0))}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}





function OfficeIssues({ heading, items }: { heading: string; items: string[] }) {
  return (
    <div
      className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300"
      role="status"
      data-slot="office-issues"
    >
      <p className="flex items-start gap-1.5 font-medium">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {heading}
      </p>
      {items.length ? (
        <ul className="list-disc space-y-0.5 pl-5">
          {items.map((p, i) => (
            <li key={i} className="break-words">
              {p}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}


function ImpactNotice({ impact }: { impact: OfficeImpact }) {
  const notice = impactNotice(impact);
  if (notice.tone === "warn")
    return (
      <OfficeIssues
        heading={notice.lossy ? ait.impactLossy() : ait.impactProblems()}
        items={notice.items}
      />
    );
  if (notice.tone === "muted")
    return (
      <p className="text-muted-foreground text-xs" data-slot="office-unchecked">
        {ait.impactUnchecked()}
      </p>
    );
  return null;
}


function execItem(
  out: OfficeExecOut,
  proposal: OfficeProposal,
  base: { kind: "office"; code: string },
): ReceiptItem {
  if (out.status === "applied")
    return {
      ...base,
      status: "applied",
      version: out.version ?? out.latest_version ?? undefined,
      readback: out.readback ?? "",
      ...(out.problems?.length ? { problems: out.problems } : {}),

      ...(out.refreshable?.length ? { refreshable: out.refreshable } : {}),
    };
  if (out.status === "conflict")
    return {
      ...base,
      status: "conflict",
      message: `最新是第 ${out.latest_version} 版，你读的是第 ${proposal.baseVersion} 版`,
    };
  if (out.status === "already") return { ...base, status: "already" };
  return {
    ...base,
    status: out.status === "invalid" ? "invalid" : "failed",
    message: out.message || out.status,
  };
}

const verdictText = (verdict: Verdict): string =>
  verdict.status === "already"
    ? ait.verdictAlready()
    : verdict.status === "conflict"
      ? ait.verdictConflict(verdict.version)
      : verdict.status === "invalid"
        ? ait.verdictInvalid(verdict.message)
        : verdict.status === "unavailable"
          ? ait.execUnavailable()
          : ait.verdictReady(verdict.version);






export function OfficeCard({
  part,
  answered,
  confirmed,
  lastCall,
  messageId,
}: {
  part: UiPart;
  answered: boolean;
  confirmed: boolean;

  lastCall: boolean;
  messageId: string;
}) {
  const { locale } = useLocale();
  const client = useQueryClient();
  const { sendText, sessionId, openArtifact } = useAssistantActions();
  const index = useAssistantIndex();
  const proposal = officeProposalOf(part.input, part.output);
  const callId = String(part.toolCallId);
  const key = proposal ? officeProposalKey(callId, proposal) : "";
  const [local, setLocal] = useState<Receipt | null>(null);
  const [outbox, setOutbox] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState<"apply" | "undo" | null>(null);
  const sentRef = useRef<Receipt | null>(null);
  const receipt = local ?? index.receipts.get(key) ?? undefined;
  const phase = cardPhase({ partState: String(part.state), receipt, answered, confirmed });
  const file = useArtifact(sessionId ?? null, proposal?.artifactId ?? null);
  const title = file.data?.title;

  const gone = (file.error as { status?: number } | null)?.status === 404;
  const preview = useQuery({
    queryKey: ["assistant", "office-preview", sessionId, callId, key],
    enabled: phase === "pending" && !!sessionId && !!proposal,
    queryFn: () => evaluate(sessionId!, proposal!, { messageId, callId, locale }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });



  const recorded = useQuery({
    queryKey: ["assistant", "office-exec", sessionId, callId, key],
    enabled:
      (phase === "pending" || (phase === "unclear" && lastCall)) &&
      !!sessionId &&
      !!proposal &&
      !local,
    queryFn: () => serverExecution(sessionId!, proposal!, { messageId, callId }),

    refetchInterval: ({ state }) =>
      phase === "unclear" && state.status === "success" && state.data?.status === "running"
        ? 2000
        : false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const recordedOut = lastCall ? recorded.data : undefined;
  useEffect(() => {
    if (!recordedOut || !proposal || local || busy) return;
    if (recordedOut.status === "running" || recordedOut.status === "failed") return;
    const next = {
      call: key,
      items: [
        execItem(recordedOut, proposal, {
          kind: "office",
          code: (title ?? proposal.artifactId).slice(0, 200),
        }),
      ],
    };
    setLocal(next);
    setOutbox(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordedOut]);

  useEffect(() => {
    if (!outbox || !sendText) return;
    const attempt = () => {
      if (sentRef.current === outbox || !sendText(receiptText(outbox))) return;
      sentRef.current = outbox;
      window.clearInterval(timer);
      setOutbox(null);
    };
    const timer = window.setInterval(attempt, 300);
    attempt();
    return () => window.clearInterval(timer);
  }, [outbox, sendText]);

  if (!proposal) return null;
  const Icon = ICONS[proposal.format];
  const finish = (item: ReceiptItem) => {
    const next = { call: key, items: [item] };
    setLocal(next);
    setOutbox(next);
  };


  const refresh = () => {
    void refetchFile(client, proposal.artifactId);
    if (sessionId)
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sessionId] });
  };
  const item = receipt?.items[0];

  const base = { kind: "office", code: (title ?? proposal.artifactId).slice(0, 200) } as const;

  const approve = async () => {
    if (!sessionId) return;
    setBusy("apply");


    const live = liveOffice(proposal.artifactId);
    try {
      await live?.flush();

      const server = await executeOnServer(sessionId, proposal, { messageId, callId }, locale);
      if (server) {
        if (server.status === "applied") {
          refresh();
          live?.reload();
        }
        finish(execItem(server, proposal, base));
        return;
      }

      finish({ ...base, status: "failed", message: ait.execUnavailable() });
    } catch (error) {
      if (error instanceof LiveOfficeHeld) {

        toast.error(error.message);
        return;
      }
      finish({
        ...base,
        status: "failed",
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(null);
    }
  };
  const undo = async () => {
    if (!sessionId || !item?.version) return;
    setBusy("undo");
    const live = liveOffice(proposal.artifactId);
    try {
      await live?.flush();
      const done = await undoApplied(
        sessionId,
        proposal.artifactId,
        item.version,
        proposal.baseVersion,
        messageId,
      );
      if (!done) {
        toast.info(ait.undoTooLate());
        return;
      }
      refresh();
      live?.reload();
      finish({ ...base, status: "undone", version: done.latest_version });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const verdict = preview.data;
  const canAct = phase === "pending" && !!sendText && !!sessionId && busy === null;
  return (
    <div
      className={cn(CARD, phase === "pending" ? CARD_WAITING : CARD_QUIET, "space-y-3 p-3")}
      data-slot="office-card"
      data-phase={phase}
      data-verdict={verdict?.status ?? (preview.isError ? "error" : "loading")}
      data-status={item?.status}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
          {proposal.summary}
        </p>
        <span className="text-muted-foreground shrink-0 text-xs">
          {phase === "pending"
            ? editText.waitingApproval()
            : phase === "resolved"
              ? editText.handled()
              : phase === "ignored"
                ? editText.ignored()
                : phase === "unclear"
                  ? editText.unclear()
                  : editText.drafting()}
        </span>
      </div>
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
        <span>{ait.cardMeta(proposal.changes.length, proposal.baseVersion)}</span>
        {gone ? (
          <span data-slot="office-file-gone">{ot.fileDeleted()}</span>
        ) : openArtifact ? (
          <button
            type="button"
            className="text-primary underline-offset-2 hover:underline"
            data-action="office-open"
            onClick={() => openArtifact(proposal.artifactId)}
          >
            {ait.openFile()}
          </button>
        ) : null}
      </p>
      {proposal.notes.length ? (
        <p className="text-muted-foreground text-xs" data-slot="office-notes">
          {ait.fixedNotes(proposal.notes.join("；"))}
        </p>
      ) : null}
      {phase === "pending" ? (
        preview.isLoading ? (
          <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <Loader2 className="size-3.5 animate-spin" /> {ait.previewing()}
          </p>
        ) : preview.isError ? (
          gone ? null : (
            <p className="text-destructive text-xs">{ait.previewFailed(String(preview.error))}</p>
          )
        ) : verdict ? (
          <div className="space-y-2">
            {verdict.status === "ready" ? <Blocks blocks={verdict.run.blocks} /> : null}
            {verdict.status === "ready" ? <ImpactNotice impact={verdict.impact} /> : null}
            {verdict.status === "ready" && verdict.run.readback ? (
              <details className="text-xs">
                <summary className="text-muted-foreground cursor-pointer">{ait.readback()}</summary>
                <pre
                  className="bg-muted mt-1 max-h-48 overflow-auto rounded p-2 whitespace-pre-wrap"
                  data-slot="office-dry-run"
                >
                  {verdict.run.readback}
                </pre>
              </details>
            ) : null}
            <p
              className={cn(
                "text-xs",
                verdict.status === "ready" ? "text-muted-foreground" : "text-destructive",
              )}
              data-slot="office-verdict"
            >
              {verdictText(verdict)}
            </p>
          </div>
        ) : null
      ) : null}
      {item ? (
        <div className="space-y-1" data-slot="office-result">
          <p className="text-muted-foreground text-xs">
            {itemPhrase(item)}
            {item.version && item.status === "applied"
              ? ` · ${ait.savedVersion(item.version)}`
              : ""}
          </p>
          {item.status === "applied" && item.readback ? (
            <details className="text-xs">
              <summary className="text-muted-foreground cursor-pointer">{ait.readback()}</summary>
              <pre
                className="bg-muted mt-1 max-h-48 overflow-auto rounded p-2 whitespace-pre-wrap"
                data-slot="office-readback"
              >
                {item.readback}
              </pre>
            </details>
          ) : null}
          {item.problems?.length ? (
            <OfficeIssues heading={ait.resultProblems()} items={item.problems} />
          ) : null}

          {item.status === "applied" ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy !== null}
              data-action="office-undo"
              onClick={() => void undo()}
            >
              {busy === "undo" ? editText.applying() : editText.undo()}
            </Button>
          ) : null}
        </div>
      ) : null}
      {phase === "unclear" ? (


        recorded.isError || recorded.isPaused ? (
          <p className="text-warning-foreground text-xs" data-slot="office-record-unknown">
            {ait.recordUnknown()}
          </p>
        ) : recorded.isLoading || recordedOut?.status === "running" ? (
          <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <Loader2 className="size-3.5 animate-spin" />
            {recorded.isLoading ? ait.checkingRecord() : editText.applying()}
          </p>
        ) : (
          <UnclearNotice />
        )
      ) : null}
      {phase === "pending" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!canAct || verdict?.status !== "ready"}
              data-action="office-approve"
              onClick={() => void approve()}
            >
              {busy === "apply" ? editText.applying() : ait.approve()}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canAct}
              data-action="office-reject"
              onClick={() => finish({ ...base, status: "rejected" })}
            >
              {editText.reject()}
            </Button>
            {verdict && verdict.status !== "ready" ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!canAct}
                onClick={() =>
                  finish(
                    verdict.status === "unavailable"
                      ? { ...base, status: "failed", message: ait.execUnavailable() }
                      : {
                          ...base,
                          status: verdict.status,
                          ...(verdict.status === "invalid" ? { message: verdict.message } : {}),
                        },
                  )
                }
              >
                {ait.tellAssistant()}
              </Button>
            ) : null}
          </div>
          <p className="text-muted-foreground text-xs">{ait.approvalHint()}</p>
        </div>
      ) : null}
    </div>
  );
}
