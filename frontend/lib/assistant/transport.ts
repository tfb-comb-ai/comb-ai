import { DefaultChatTransport, type UIMessage, type UIMessageChunk } from "ai";

import { fetchWithAuth } from "@/lib/api";
import type { ChatContextItem } from "@/lib/assistant.gen";

import { mergeContext } from "./ask-ai";
import { ATTACHMENT_PART } from "./attachments/refs";
import { dropUnknownTags, fieldsOf, type MentionKind } from "./mentions";








export type TransportOptions = {
  sessionId: () => string;
  context: () => ChatContextItem[];
  locale: () => string;

  edit?: () => string | null;

  model?: () => string | null;

  resumeUserId?: () => string | null;




  mentionPayload?: (kind: MentionKind, id: string) => ChatContextItem | undefined;

  thinking?: () => string | null;

  plan?: () => boolean;

  pageStyle?: () => string | null;

  knownTags?: () => { styles: string[]; analyses: string[] } | null;

  onDroppedTags?: (labels: string[]) => void;
};

export const CHAT_API = "/api/v1/assistant/chat";


class AssistantTransport extends DefaultChatTransport<UIMessage> {
  protected override processResponseStream(stream: ReadableStream<Uint8Array>) {
    return super.processResponseStream(stream).pipeThrough(
      new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform(chunk, controller) {
          if (chunk.type === "abort") throw new DOMException("回答已停止", "AbortError");
          controller.enqueue(chunk);
        },
      }),
    );
  }
}

type Base = {
  id: string;
  context: ChatContextItem[];
  locale: string;
  model?: string;
};
type SubmitBody = Base & {
  trigger: "submit-message";
  messages: { id: string; role: "user"; parts: UIMessage["parts"] }[];
  edit_message_id?: string;
  skills?: string[];
  style_tag?: string;
  analysis_tag?: string;
  page_template?: string;
};
type RegenerateBody = Base & { trigger: "regenerate-message"; message_id: string };







export function buildChatBody(
  messages: UIMessage[],
  opts: TransportOptions,
  request?: { trigger?: "submit-message"; editMessageId?: string | null },
): SubmitBody;
export function buildChatBody(
  messages: UIMessage[],
  opts: TransportOptions,
  request: { trigger: "regenerate-message" },
): RegenerateBody;
export function buildChatBody(
  messages: UIMessage[],
  opts: TransportOptions,
  request: {
    trigger?: "submit-message" | "regenerate-message";
    editMessageId?: string | null;
  } = {},
): SubmitBody | RegenerateBody {
  const model = opts.model?.() ?? null;
  const thinking = opts.thinking?.() ?? null;
  const base = {
    id: opts.sessionId(),
    context: opts.context(),
    locale: opts.locale(),
    ...(model ? { model } : {}),
    ...(thinking ? { thinking } : {}),
    ...(opts.plan?.() ? { plan: true } : {}),
    ...(opts.pageStyle?.() ? { page_style: opts.pageStyle() } : {}),
  };
  if (request.trigger === "regenerate-message") {
    const user = [...messages].reverse().find((m) => m.role === "user");
    if (!user) throw new Error("没有可以重新生成的用户消息");
    return { ...base, trigger: "regenerate-message", message_id: user.id };
  }
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user") {
    throw new Error("助手聊天只能由一条用户消息触发");
  }
  const known = opts.knownTags?.() ?? null;
  const dropped: string[] = [];
  const parts = last.parts.map((p) => {
    if (p.type !== "text" || !known) return p;
    const kept = dropUnknownTags(p.text, known);
    dropped.push(...kept.dropped);
    return kept.dropped.length ? { ...p, text: kept.text } : p;
  });
  if (dropped.length) opts.onDroppedTags?.(dropped);
  const text = parts.map((p) => (p.type === "text" ? p.text : "")).join("");
  const fields = fieldsOf(text, opts.mentionPayload);
  const skills = fields.skills;
  return {
    ...base,

    ...(fields.context.length ? { context: mergeContext(base.context, fields.context) } : {}),
    messages: [{ id: last.id, role: "user", parts: parts.map(wirePart) }],
    trigger: "submit-message",
    ...(request.editMessageId ? { edit_message_id: request.editMessageId } : {}),
    ...(skills.length ? { skills } : {}),
    ...(fields.styleTag ? { style_tag: fields.styleTag } : {}),
    ...(fields.analysisTag ? { analysis_tag: fields.analysisTag } : {}),
    ...(fields.pageTemplate ? { page_template: fields.pageTemplate } : {}),
  };
}

export { MINE } from "./mentions";


function wirePart(part: UIMessage["parts"][number]): UIMessage["parts"][number] {
  if (part.type !== ATTACHMENT_PART) return part;
  const { id } = (part as { data: { id: string } }).data;
  return { type: ATTACHMENT_PART, data: { id } };
}

export function createAssistantTransport(opts: TransportOptions) {
  let connection = new AbortController();
  const transport = new AssistantTransport({
    api: CHAT_API,
    fetch: (input, init) =>
      fetchWithAuth(input, {
        ...init,
        signal: init?.signal
          ? AbortSignal.any([init.signal, connection.signal])
          : connection.signal,
      }),
    prepareReconnectToStreamRequest: () => {
      const parent = opts.resumeUserId?.();
      return {
        api: `/api/v1/assistant/sessions/${opts.sessionId()}/stream${parent ? `?user_message_id=${encodeURIComponent(parent)}` : ""}`,
      };
    },
    prepareSendMessagesRequest: ({ messages, trigger }) => ({
      body:
        trigger === "regenerate-message"
          ? buildChatBody(messages, opts, { trigger })
          : buildChatBody(messages, opts, { editMessageId: opts.edit?.() ?? null }),
    }),
  });
  return Object.assign(transport, {

    disconnect() {
      connection.abort();
      connection = new AbortController();
    },
  });
}
