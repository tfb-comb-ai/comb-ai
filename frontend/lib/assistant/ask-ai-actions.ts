"use client";

import {
  hostAvailable,
  labeled,
  shortcutsFor,
  toContextItem,
  type ShortcutText,
} from "@/lib/assistant/ask-ai";
import { dock } from "@/lib/assistant/dock-store";
import { useChatOptions } from "@/lib/assistant/options";
import { t } from "@/lib/assistant/text";
import type { AskAi } from "@/lightdash/adapter";

const SHORTCUTS: ShortcutText = {
  summarizeChart: t.askAiSummarizeChart,
  summarizeDashboard: t.askAiSummarizeDashboard,
  compare: t.askAiCompare,
  anomalies: t.askAiAnomalies,
  split: t.askAiSplit,
  focus: t.askAiFocus,
};


export const askFromHost = (ask: AskAi): void =>
  dock.ask({ item: toContextItem(labeled(ask)), suggestions: shortcutsFor(ask, SHORTCUTS) });





export function useAskAiAvailable(): boolean {
  const options = useChatOptions();
  return hostAvailable(options.isError ? [] : options.data?.models);
}
