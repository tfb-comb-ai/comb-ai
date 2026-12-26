import { userText, type ChatMessage } from "./conversation-text";
import { joinContinuations } from "./tool-groups";


export type OpenAIToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};
export type OpenAIMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: OpenAIToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type OpenAIConversation = {
  title: string;
  exported_at: string;
  messages: OpenAIMessage[];
};

const json = (value: unknown) => JSON.stringify(value ?? {});













export function conversationToOpenAI(
  title: string,
  messages: ChatMessage[],
  exportedAt: Date,
): OpenAIConversation {
  const out: OpenAIMessage[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") {
      const content = userText(message);
      if (content.trim()) out.push({ role: message.role, content });
      continue;
    }
    let text = "";
    let calls: { call: OpenAIToolCall; result: string }[] = [];
    let lead: string | null = null;
    const closeBatch = () => {
      if (!calls.length) return;
      out.push({
        role: "assistant",
        content: lead,
        tool_calls: calls.map(({ call }) => call),
      });
      for (const { call, result } of calls)
        out.push({ role: "tool", tool_call_id: call.id, content: result });
      calls = [];
      lead = null;
    };
    const flushText = () => {
      if (text.trim()) out.push({ role: "assistant", content: text });
      text = "";
    };
    for (const part of joinContinuations(message.parts)) {
      if (part.type === "text") {
        closeBatch();
        const piece = String(part.text ?? "");
        if (piece.trim()) text = text ? `${text}\n\n${piece}` : piece;
      } else if (part.type === "data-steer") {
        closeBatch();
        flushText();
        const steer = part.data as { text?: string } | undefined;
        if (steer?.text?.trim()) out.push({ role: "user", content: steer.text });
      } else if (part.type === "step-start") {
        closeBatch();
      } else if (part.type.startsWith("tool-")) {
        const failed = part.state === "output-error";
        if (!failed && part.state !== "output-available") continue;
        if (!calls.length) {
          lead = text.trim() ? text : null;
          text = "";
        }
        const output = part.output;
        calls.push({
          call: {
            id: String(part.toolCallId),
            type: "function",
            function: { name: part.type.slice("tool-".length), arguments: json(part.input) },
          },
          result: failed
            ? String(part.errorText ?? "")
            : typeof output === "string"
              ? output
              : JSON.stringify(output ?? null),
        });
      }
    }
    closeBatch();
    flushText();
  }
  return { title, exported_at: exportedAt.toISOString(), messages: out };
}
