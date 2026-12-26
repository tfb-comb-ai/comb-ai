import type { ChatContextItem } from "@/lib/assistant.gen";
import { MAX_CONTEXT_ITEMS } from "@/lib/assistant/context-registry";
import { isDatasetBinding, type ExplorerBinding } from "@/lib/explorer-source";
import { buildNativeQuery } from "@/lib/native-query";
import type { AskAi } from "@/lightdash/adapter";


export function toContextItem(ask: AskAi): ChatContextItem {
  const item: ChatContextItem = { kind: ask.kind, id: ask.id, label: ask.label };
  if (ask.kind === "chart" && ask.dashboardId) item.report = ask.dashboardId;
  if (ask.query) item.query = ask.query as unknown as Record<string, unknown>;
  if (ask.kind === "dashboard" && ask.queries?.length)
    item.queries = ask.queries.map((tile) => ({
      label: tile.label,
      query: tile.query as unknown as Record<string, unknown>,
    }));
  return item;
}






export function explorerAsk(
  kind: "graphic" | "perspective",
  id: string,
  label: string,
  binding: ExplorerBinding | null,
): AskAi | null {
  if (!binding || isDatasetBinding(binding)) return null;
  const view = binding.model.members.find((m) => m.name === binding.view_name);
  if (!view) return null;
  const query = buildNativeQuery({
    modelId: binding.model.id,
    view: binding.view_name,
    releaseId: binding.model.release_id,
    measures: view.measures.map((m) => m.name),
    dimensions: view.dimensions.map((d) => d.name),
  });
  return { kind, id, label, query };
}


export const labeled = (ask: AskAi): AskAi => ({ ...ask, label: ask.label || ask.id.slice(0, 8) });

export type ShortcutText = {
  summarizeChart: () => string;
  summarizeDashboard: () => string;
  compare: () => string;
  anomalies: () => string;
  split: () => string;
  focus: () => string;
};


export function shortcutsFor(ask: AskAi, text: ShortcutText): string[] {
  if (ask.kind === "dashboard") return [text.summarizeDashboard(), text.compare(), text.focus()];
  return [text.summarizeChart(), text.compare(), text.anomalies(), text.split()];
}


export const hostAvailable = (models: { length: number } | undefined): boolean =>
  models === undefined || models.length > 0;

const keyOf = (item: ChatContextItem) => `${item.kind}\u0000${item.id}`;





export function mergeContext(
  registered: ChatContextItem[],
  asked: ChatContextItem[],
): ChatContextItem[] {
  if (asked.length === 0) return registered;
  const taken = new Set(asked.map(keyOf));
  return [...registered.filter((item) => !taken.has(keyOf(item))), ...asked].slice(
    -MAX_CONTEXT_ITEMS,
  );
}
