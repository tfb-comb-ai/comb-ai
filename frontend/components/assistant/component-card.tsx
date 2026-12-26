"use client";

import { Puzzle } from "lucide-react";
import { cn } from "@/lib/utils";
import { CARD, CARD_QUIET, CARD_WAITING } from "@/components/assistant/card-shell";
import { useEffect, useRef, useState } from "react";

import { useAssistantActions, useAssistantIndex } from "@/components/assistant/assistant-context";
import { UnclearNotice } from "@/components/assistant/unclear-notice";
import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { useApplyComponent, useComponentPreview } from "@/lib/assistant/component-hooks";
import {
  componentProposalKey,
  componentProposalOf,
  previewVerdict,
  type PreviewVerdict,
} from "@/lib/assistant/component-proposal";
import { t as editText } from "@/lib/assistant/edit-text";
import { cardPhase, itemPhrase } from "@/lib/assistant/proposal-view";
import { receiptText, type Receipt, type ReceiptItem } from "@/lib/assistant/receipt";
import { t } from "@/lib/assistant/text";
import type { UiPart } from "@/lib/assistant/tool-groups";
import type { PageStatus } from "@/lib/data-app";

const verdictText = (verdict: PreviewVerdict): string => {
  switch (verdict.reason) {
    case "ready":
      return t.componentPreviewReady();
    case "empty":
      return t.componentPreviewEmpty();
    case "none":
      return t.componentPreviewNone();
    case "error":
      return t.componentPreviewError(verdict.message);
    default:
      return t.componentPreviewWaiting();
  }
};







export function ComponentCard({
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
  const apply = useApplyComponent();
  const proposal = componentProposalOf(part.input);
  const callId = String(part.toolCallId);
  const key = proposal ? componentProposalKey(callId, proposal) : "";
  const [local, setLocal] = useState<Receipt | null>(null);
  const [outbox, setOutbox] = useState<Receipt | null>(null);
  const [status, setStatus] = useState<PageStatus | null>(null);
  const sentRef = useRef<Receipt | null>(null);
  const receipt = local ?? index.receipts.get(key) ?? undefined;
  const phase = cardPhase({ partState: String(part.state), receipt, answered, confirmed });
  const ref = sessionId ? { session_id: sessionId, message_id: messageId, call_id: callId } : null;
  const preview = useComponentPreview(ref, phase === "pending");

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
  const { component } = proposal;
  const problems = preview.data?.problems ?? [];
  const verdict = previewVerdict(status, component.key);
  const finish = (item: ReceiptItem) => {
    const next = { call: key, items: [item] };
    setLocal(next);
    setOutbox(next);
  };
  const approve = () => {
    if (!ref) return;
    apply.mutate(ref, {
      onSuccess: (result) =>
        finish({
          kind: "component",
          code: component.key,
          status: result.status,
          message: result.message,
          created: true,
        }),
      onError: (e) =>
        finish({ kind: "component", code: component.key, status: "failed", message: e.message }),
    });
  };
  const item = receipt?.items[0];
  const canAct = phase === "pending" && !!sendText && !!ref;

  return (
    <div
      className={cn(CARD, phase === "pending" ? CARD_WAITING : CARD_QUIET, "space-y-3 p-3")}
      data-slot="component-card"
      data-phase={phase}
      data-preview={verdict.reason}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <Puzzle className="text-muted-foreground size-4" aria-hidden />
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
        {t.componentProposal()} · <code>{component.key}</code> {component.name}
      </p>
      <p className="text-sm">{component.description}</p>
      <div className="space-y-1">
        <p className="text-muted-foreground text-xs">{t.componentProps()}</p>
        <ul className="space-y-0.5 text-xs" data-slot="component-props">
          {component.props.map((prop) => (
            <li key={prop.name} className="flex flex-wrap items-baseline gap-1.5">
              <code>data-{prop.name}</code>
              <span className="text-muted-foreground">{prop.type}</span>
              {prop.required ? <Badge variant="secondary">{t.componentRequired()}</Badge> : null}
              <span className="text-muted-foreground">{prop.description}</span>
            </li>
          ))}
        </ul>
      </div>
      <details className="text-xs">
        <summary className="text-muted-foreground cursor-pointer">{t.componentSource()}</summary>
        <pre className="bg-muted mt-1 max-h-64 overflow-auto rounded p-2 whitespace-pre-wrap">
          {component.runtime}
        </pre>
        <pre className="bg-muted mt-1 max-h-40 overflow-auto rounded p-2 whitespace-pre-wrap">
          {component.example}
        </pre>
      </details>
      {phase === "pending" ? (
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{t.componentPreview()}</p>
          {problems.length ? (
            <p className="text-destructive text-xs" data-slot="component-problems">
              {t.componentProblems(problems.join("；"))}
            </p>
          ) : preview.data?.html ? (
            <div className="h-72 overflow-hidden rounded border" data-slot="component-preview">
              <DataAppViewer html={preview.data.html} canExport={false} onStatus={setStatus} />
            </div>
          ) : null}
          {!problems.length ? (
            <p
              className={
                verdict.ready
                  ? "text-muted-foreground text-xs"
                  : verdict.reason === "error" || verdict.reason === "empty"
                    ? "text-destructive text-xs"
                    : "text-muted-foreground text-xs"
              }
              data-slot="component-verdict"
            >
              {verdictText(verdict)}
            </p>
          ) : null}
        </div>
      ) : null}
      {item ? (
        <p className="text-muted-foreground text-xs" data-slot="component-result">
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
              disabled={!canAct || !verdict.ready || problems.length > 0 || apply.isPending}
              onClick={approve}
            >
              {apply.isPending ? editText.applying() : editText.approve()}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canAct || apply.isPending}
              onClick={() => finish({ kind: "component", code: component.key, status: "rejected" })}
            >
              {editText.reject()}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">{t.componentApprovalHint()}</p>
        </div>
      ) : null}
    </div>
  );
}
