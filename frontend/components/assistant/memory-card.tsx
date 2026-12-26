"use client";

import { Brain } from "lucide-react";
import { cn } from "@/lib/utils";
import { CARD, CARD_QUIET, CARD_WAITING } from "@/components/assistant/card-shell";
import { useEffect, useRef, useState } from "react";

import { useAssistantActions, useAssistantIndex } from "@/components/assistant/assistant-context";
import { DiffView } from "@/components/assistant-settings/prompt-editor";
import { UnclearNotice } from "@/components/assistant/unclear-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { useApplyMemory, useMemories } from "@/lib/assistant/memory-hooks";
import {
  memoryProposalKey,
  memoryProposalOf,
  previewBody,
  targetBody,
  type MemoryChange,
} from "@/lib/assistant/memory-proposal";
import { cardPhase, itemPhrase } from "@/lib/assistant/proposal-view";
import { receiptText, type Receipt, type ReceiptItem } from "@/lib/assistant/receipt";
import { t as editText } from "@/lib/assistant/edit-text";
import { t } from "@/lib/assistant/text";
import type { UiPart } from "@/lib/assistant/tool-groups";

const actionLabel = (change: MemoryChange) =>
  change.action === "general"
    ? t.memoryActionGeneral()
    : change.action === "create"
      ? t.memoryActionCreate(change.title)
      : change.action === "update"
        ? t.memoryActionUpdate(change.title)
        : t.memoryActionDelete(change.title);






export function MemoryCard({
  part,
  answered,
  confirmed,
  messageId,
}: {
  part: UiPart;
  answered: boolean;
  confirmed: boolean;
  messageId: string;
}) {
  useLocale();
  const { sendText, sessionId } = useAssistantActions();
  const index = useAssistantIndex();
  const apply = useApplyMemory();
  const proposal = memoryProposalOf(part.input);
  const callId = String(part.toolCallId);
  const key = proposal ? memoryProposalKey(callId, proposal) : "";
  const [local, setLocal] = useState<Receipt | null>(null);
  const [outbox, setOutbox] = useState<Receipt | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const sentRef = useRef<Receipt | null>(null);
  const receipt = local ?? index.receipts.get(key) ?? undefined;
  const phase = cardPhase({ partState: String(part.state), receipt, answered, confirmed });

  const memories = useMemories(phase === "pending" || phase === "unclear");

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
  const { change } = proposal;
  const code = change.action === "general" ? t.generalNote() : change.title;

  const current = memories.data ? targetBody(memories.data, change) : undefined;
  const preview = previewBody(current ?? undefined, change);
  const ready = phase === "pending" && (change.action === "create" || memories.data !== undefined);

  const stale = ready && (current === null || preview.after === null);
  const canEdit = change.action !== "delete";
  const finish = (item: ReceiptItem) => {
    const next = { call: key, items: [item] };
    setLocal(next);
    setOutbox(next);
  };
  const approve = () => {
    if (!sessionId) return;
    apply.mutate(
      {
        session_id: sessionId,
        message_id: messageId,
        call_id: callId,
        ...(edited !== null ? { body: edited } : {}),
      },
      {
        onSuccess: (result) =>
          finish({
            kind: "memory",
            code,
            status: result.status,
            message: result.message,
            ...(edited !== null ? { edited: [{ path: "/body", value: edited }] } : {}),
          }),
        onError: (e) => finish({ kind: "memory", code, status: "failed", message: e.message }),
      },
    );
  };
  const item = receipt?.items[0];
  const canAct = phase === "pending" && !!sendText && !!sessionId;

  return (
    <div
      className={cn(CARD, phase === "pending" ? CARD_WAITING : CARD_QUIET, "space-y-3 p-3")}
      data-slot="memory-card"
      data-phase={phase}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <Brain className="text-muted-foreground size-4" aria-hidden />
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
      <p className="text-muted-foreground text-xs">
        {t.memoryProposal()} · {actionLabel(change)}
      </p>
      {change.action === "create" && change.bind?.length ? (
        <div className="flex flex-wrap gap-1">
          {change.bind.map((b) => (
            <Badge key={`${b.kind}:${b.code}`} variant="secondary">
              {b.kind} {b.code}
            </Badge>
          ))}
        </div>
      ) : null}
      {phase === "pending" && edited !== null ? (
        <Textarea
          aria-label={t.memoryEditBeforeApprove()}
          rows={6}
          value={edited}
          onChange={(e) => setEdited(e.target.value)}
        />
      ) : phase !== "pending" || ready ? (
        <DiffView before={preview.before} after={edited ?? preview.after ?? preview.before} />
      ) : null}
      {stale ? <p className="text-warning-foreground text-xs">{t.memoryChangedSince()}</p> : null}
      {item ? (
        <p className="text-muted-foreground text-xs" data-slot="memory-result">
          {itemPhrase(item)}
        </p>
      ) : null}
      {phase === "unclear" ? <UnclearNotice /> : null}
      {phase === "pending" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!canAct || !ready || stale || apply.isPending}
              onClick={approve}
            >
              {apply.isPending ? editText.applying() : editText.approve()}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canAct || apply.isPending}
              onClick={() => finish({ kind: "memory", code, status: "rejected" })}
            >
              {editText.reject()}
            </Button>
            {canEdit && edited === null ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!canAct || !ready || stale}
                onClick={() => setEdited(preview.after ?? "")}
              >
                {t.memoryEditBeforeApprove()}
              </Button>
            ) : null}
          </div>
          <p className="text-muted-foreground text-xs">{t.memoryApprovalHint()}</p>
        </div>
      ) : null}
    </div>
  );
}
