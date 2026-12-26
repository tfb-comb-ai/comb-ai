"use client";

import { useEffect } from "react";

import { askFromHost, useAskAiAvailable } from "@/lib/assistant/ask-ai-actions";
import { registerAskAiHost } from "@/lightdash/adapter";








export function AskAiBridge() {
  const available = useAskAiAvailable();
  useEffect(() => {
    if (!available) return;
    return registerAskAiHost(askFromHost);
  }, [available]);
  return null;
}
