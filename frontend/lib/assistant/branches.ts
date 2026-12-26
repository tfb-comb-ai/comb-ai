import type { UIMessage } from "ai";

import type { FeedbackOut, MemoryUse, MessageOut } from "@/lib/assistant.gen";
import type { TurnUsage } from "@/lib/assistant/usage";


export type BranchMeta = {

  siblings: string[];
  status: MessageOut["status"];

  model?: string | null;

  modelId?: string | null;

  feedback?: FeedbackOut | null;

  memories?: MemoryUse[];

  usage?: TurnUsage;

  thinking?: string | null;
};

export type DisplayMessage = UIMessage<BranchMeta>;






function partsOf(row: MessageOut): DisplayMessage["parts"] {
  const parts =
    row.role === "user" || row.status === "complete"
      ? row.parts
      : row.parts.map((part) => (part.toolCallId ? { ...part, unfinished: true } : part));
  return parts as DisplayMessage["parts"];
}








export function toDisplayMessages(rows: MessageOut[]): DisplayMessage[] {
  const out: DisplayMessage[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (row.role === "assistant" && last?.role === "assistant") {
      last.parts = [...last.parts, ...partsOf(row)];
      last.metadata = {
        siblings: last.metadata?.siblings ?? [row.id],
        status: row.status,
        model: row.llm_model ?? last.metadata?.model ?? null,
        modelId: row.llm_model_id ?? last.metadata?.modelId ?? null,
        ...(last.metadata?.feedback ? { feedback: last.metadata.feedback } : {}),
        ...(last.metadata?.memories ? { memories: last.metadata.memories } : {}),
        ...(last.metadata?.usage ? { usage: last.metadata.usage } : {}),
        ...(last.metadata?.thinking ? { thinking: last.metadata.thinking } : {}),
      };
      continue;
    }
    out.push({
      id: row.id,
      role: row.role,
      parts: partsOf(row),
      metadata: {
        siblings: row.siblings?.length ? row.siblings : [row.id],
        status: row.status,
        model: row.llm_model ?? null,
        modelId: row.llm_model_id ?? null,
        ...(row.feedback ? { feedback: row.feedback } : {}),
        ...(row.memories?.length ? { memories: row.memories } : {}),
        ...(row.usage ? { usage: row.usage as TurnUsage } : {}),
        ...(row.thinking ? { thinking: row.thinking } : {}),
      },
    });
  }
  return out.filter((m) => m.role === "user" || m.parts.length > 0);
}





export function mergeServerMeta<M extends DisplayMessage>(live: M[], rows: MessageOut[]): M[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return live.map((message) => {
    const row = byId.get(message.id);
    if (!row || (!row.usage && !row.memories?.length && !row.thinking)) return message;
    return {
      ...message,
      metadata: {
        ...message.metadata,
        ...(row.usage ? { usage: row.usage as TurnUsage } : {}),
        ...(row.memories?.length ? { memories: row.memories } : {}),
        ...(row.thinking ? { thinking: row.thinking } : {}),
      },
    };
  });
}
