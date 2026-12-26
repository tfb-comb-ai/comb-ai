import { attachmentLines, attachmentsOf } from "./attachments/refs";
import { carriedOf } from "./carried";
import { fileIdsIn, plainText } from "./mentions";
import { parseReceipt } from "./receipt";
import { joinContinuations, type UiPart } from "./tool-groups";

export type ChatMessage = { role: "user" | "assistant" | "system"; parts: UiPart[] };


export const textOf = (message: Pick<ChatMessage, "parts">) =>
  message.parts.map((p) => (p.type === "text" ? String(p.text ?? "") : "")).join("");





export const userText = (message: Pick<ChatMessage, "parts">) => {
  const text = textOf(message);
  const inline = new Set(fileIdsIn(text));
  const files = attachmentLines(
    message.parts.filter(
      (p) =>
        !(p.data as { id?: string } | undefined)?.id || !inline.has((p.data as { id: string }).id),
    ),
  );
  return [plainText(text), files].filter(Boolean).join("\n\n");
};


export const isReceipt = (message: ChatMessage) =>
  message.role === "user" &&
  (parseReceipt(textOf(message)) !== null || carriedOf(textOf(message)) !== null);





export function messageCopyText(message: ChatMessage): string {
  if (message.role !== "assistant") return userText(message);
  return joinContinuations(message.parts)
    .flatMap((part) =>
      part.type === "text" && String(part.text ?? "").trim() ? [String(part.text)] : [],
    )
    .join("\n\n");
}


export function conversationTitle(messages: ChatMessage[]): string | null {
  return (
    messages
      .filter((m) => m.role === "user" && !isReceipt(m))
      .map((m) =>
        (
          plainText(textOf(m)).split(/\s+/).join(" ").trim() ||
          (attachmentsOf(m.parts)[0]?.name ?? "")
        ).slice(0, 30),
      )
      .find(Boolean) ?? null
  );
}


export function exportFileName(title: string, ext: string, fallback: string): string {
  const cleaned = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 80)
    .trim();
  return `${cleaned || fallback}.${ext}`;
}
