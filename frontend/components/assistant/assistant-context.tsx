"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { EMPTY_INDEX, type AssistantIndex } from "@/lib/assistant/charts";
import { useLatestCallback } from "@/lib/use-latest-callback";





const IndexContext = createContext<AssistantIndex>(EMPTY_INDEX);
type Actions = {

  sendText?: (text: string) => boolean;
  openArtifact?: (id: string) => void;

  spaceId?: string | null;
  sessionId?: string | null;
};
const ActionsContext = createContext<Actions>({});

export function AssistantProvider({
  index,
  sendText,
  openArtifact,
  spaceId,
  sessionId,
  children,
}: {
  index: AssistantIndex;
  sendText?: (text: string) => boolean;
  openArtifact?: (id: string) => void;
  spaceId?: string | null;
  sessionId?: string | null;
  children: ReactNode;
}) {


  const send = useLatestCallback((text: string) => sendText?.(text) ?? false);
  const open = useLatestCallback((id: string) => openArtifact?.(id));
  const canSend = Boolean(sendText);
  const canOpen = Boolean(openArtifact);
  const actions = useMemo<Actions>(
    () => ({
      sendText: canSend ? send : undefined,
      openArtifact: canOpen ? open : undefined,
      spaceId,
      sessionId,
    }),
    [canSend, canOpen, send, open, spaceId, sessionId],
  );
  return (
    <IndexContext.Provider value={index}>
      <ActionsContext.Provider value={actions}>{children}</ActionsContext.Provider>
    </IndexContext.Provider>
  );
}

export const useAssistantIndex = () => useContext(IndexContext);
export const useAssistantActions = () => useContext(ActionsContext);
