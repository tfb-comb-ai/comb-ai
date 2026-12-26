"use client";

import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { AssistantChat, type ComposeRequest } from "@/components/assistant/assistant-chat";
import type { ChatContextItem, SessionDetail } from "@/lib/assistant.gen";
import type { PageRequest } from "@/lib/assistant/page-copy";
import { toDisplayMessages } from "@/lib/assistant/branches";
import type { Queued } from "@/lib/assistant/queue";
import {
  assistantSessions,
  useMarkSeen,
  useRefreshSessions,
  useSession,
} from "@/lib/assistant/hooks";


export type WorkspaceTarget = { id: string; nonce: number } | null;






type Open = { key: number; sessionId: string | null; fresh: boolean };


export function useWorkspace(target: WorkspaceTarget, visible = true) {
  const [open, setOpen] = useState<Open>(() =>
    target
      ? { key: 0, sessionId: target.id, fresh: false }
      : { key: 0, sessionId: null, fresh: true },
  );
  const current = useRef(open);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const move = useCallback((next: Open) => {
    current.current = next;
    setOpen(next);
  }, []);
  const isCurrent = useCallback(
    (target: Open) =>
      mounted.current &&
      current.current.key === target.key &&
      current.current.sessionId === target.sessionId,
    [],
  );
  const [branch, setBranch] = useState<SessionDetail | null>(null);

  const instance = useId();
  const history = useSession(open.sessionId, !open.fresh && !branch, `${instance}:${open.key}`);

  const [carry, setCarry] = useState<Queued[]>([]);
  const [carryPaused, setCarryPaused] = useState(false);

  const [offer, setOffer] = useState<{ from: string; to: string } | null>(null);
  const refreshSessions = useRefreshSessions();

  const remount = useCallback(
    (target: Open, detail: SessionDetail, pending: Queued[] = [], paused = false) => {
      if (!isCurrent(target)) return;
      setBranch(detail);
      setCarry(pending);
      setCarryPaused(paused);
      move({ ...target, key: target.key + 1, fresh: false });
    },
    [isCurrent, move],
  );
  const switchBranch = useCallback(
    async (messageId: string, leaving?: string) => {
      if (!open.sessionId || !isCurrent(open)) return;
      const detail = await assistantSessions.switchHead(open.sessionId, messageId);
      if (!isCurrent(open)) return;

      const to = detail.messages.at(-1)?.id;
      setOffer(leaving && to ? { from: leaving, to } : null);
      remount(open, detail);
    },
    [open, isCurrent, remount],
  );
  const acceptCarry = useCallback(
    async (model: string | null) => {
      if (!open.sessionId || !offer || !isCurrent(open)) return;
      const detail = await assistantSessions.carry(open.sessionId, offer.from, offer.to, model);
      setOffer(null);
      remount(open, detail);
    },
    [open, offer, isCurrent, remount],
  );
  const reloadBranch = useCallback(
    async (pending: Queued[], paused = false) => {
      if (!open.sessionId || !isCurrent(open)) return;
      const detail = await assistantSessions.reload(open.sessionId);
      remount(open, detail, pending, paused);
    },
    [open, isCurrent, remount],
  );

  const startNew = useCallback(() => {
    setOffer(null);
    setBranch(null);
    setCarry([]);
    setCarryPaused(false);
    move({ key: current.current.key + 1, sessionId: null, fresh: true });
  }, [move]);
  const select = useCallback(
    (id: string) => {
      setOffer(null);
      setBranch(null);
      setCarry([]);
      setCarryPaused(false);
      move({ key: current.current.key + 1, sessionId: id, fresh: false });
    },
    [move],
  );
  const fork = useCallback(
    async (messageId: string, model: string | null) => {
      if (!open.sessionId) return;
      const made = await assistantSessions.fork(open.sessionId, messageId, model);
      void refreshSessions();
      select(made.id);
    },
    [open, refreshSessions, select],
  );
  const created = useCallback(
    (id: string) => {
      if (isCurrent(open)) move({ ...open, sessionId: id, fresh: true });
    },
    [open, isCurrent, move],
  );


  const consumed = useRef<number | null>(target?.nonce ?? null);
  useEffect(() => {
    if (!target || consumed.current === target.nonce) return;
    consumed.current = target.nonce;
    select(target.id);
  }, [target, select]);


  useMarkSeen(open.sessionId, visible);

  const loading = !open.fresh && !branch && history.isPending;
  const detail = branch ?? (open.fresh ? undefined : history.data);
  return {
    open,
    active: visible,
    loading,
    generating: detail?.session.generating === true,
    initial: detail ? toDisplayMessages(detail.messages) : [],

    spaceId: detail ? (detail.session.space_id ?? null) : undefined,
    carry,
    carryPaused,
    select,
    startNew,
    created,
    switchBranch,
    reloadBranch,
    fork,
    carryOffer: offer !== null,
    acceptCarry,
    dismissCarry: () => setOffer(null),
  };
}

export type Workspace = ReturnType<typeof useWorkspace>;

export function WorkspaceChat({
  ws,
  onBusyChange,
  onSender,
  initialContext,
  suggestions,
  pageRequest,
  onBack,
  backLabel,
  welcome,
  compose,
  currentContext,
  onOpenArtifact,
  headerLeading,
}: {
  ws: Workspace;
  onBusyChange?: (busy: boolean) => void;
  onSender?: (send: ((text: string) => boolean) | undefined) => void;

  initialContext?: ChatContextItem[];
  suggestions?: string[];

  pageRequest?: PageRequest & { nonce: number };

  onBack?: () => void;
  backLabel?: string;

  welcome?: ReactNode;
  compose?: ComposeRequest;
  currentContext?: { kind: string; id: string } | null;
  onOpenArtifact?: (id: string) => void;
  headerLeading?: ReactNode;
}) {
  if (ws.loading)
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  return (
    <AssistantChat
      key={ws.open.key}
      sessionId={ws.open.sessionId}
      active={ws.active}
      initialMessages={ws.initial}
      initialSessionBusy={ws.generating}
      onSessionCreated={ws.created}
      onSwitchBranch={(id, leaving) => void ws.switchBranch(id, leaving)}
      onFork={ws.fork}
      carryOffer={ws.carryOffer}
      onCarry={ws.acceptCarry}
      onDismissCarry={ws.dismissCarry}
      onBranchTurnDone={(pending, paused) => void ws.reloadBranch(pending, paused)}
      initialQueue={ws.carry}
      initialQueuePaused={ws.carryPaused}
      onBusyChange={onBusyChange}
      onSender={onSender}
      sessionSpaceId={ws.spaceId}
      onStartNew={ws.startNew}
      initialContext={initialContext}
      suggestions={suggestions}
      pageRequest={pageRequest}
      onBack={onBack}
      backLabel={backLabel}
      welcome={welcome}
      compose={compose}
      currentContext={currentContext}
      onOpenArtifact={onOpenArtifact}
      headerLeading={headerLeading}
    />
  );
}
