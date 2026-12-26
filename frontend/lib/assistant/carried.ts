



export const CARRIED_MARK = "[[carried-summary]]";

export type Carried = {
  sessionId: string | null;
  messageId: string | null;
  title: string;
  summary: string;
};

export function carriedOf(text: string): Carried | null {
  if (!text.startsWith(CARRIED_MARK)) return null;
  const [head = "", ...rest] = text.split("\n");
  let meta: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(head.slice(CARRIED_MARK.length));
    if (parsed && typeof parsed === "object") meta = parsed as Record<string, unknown>;
  } catch {

  }
  const str = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    sessionId: str(meta.session_id),
    messageId: str(meta.message_id),
    title: str(meta.title) ?? "",
    summary: rest.join("\n"),
  };
}
