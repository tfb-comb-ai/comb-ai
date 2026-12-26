import { toast } from "sonner";

import type { ChatContextItem } from "@/lib/assistant.gen";
import { addToComposer } from "@/lib/assistant/composer-bus";
import { fv } from "@/lib/file-view-text";
import { locationLabel } from "@/lib/selection-copy";






export type SnippetRef =
  | { source: "repo"; path: string; read: string }
  | { source: "attachment"; attachmentId: string; name: string }
  | { source: "artifact"; artifactId: string; version: number; name: string };

const PREVIEW = 200;
const squash = (text: string) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > PREVIEW ? `${one.slice(0, PREVIEW - 1)}…` : one;
};


export const repoSnippetRead = (read: string): string | null =>
  read === "live" || /^change:[\w-]{1,64}$/.test(read) ? read : null;

export function snippetItem(
  ref: SnippetRef,
  lines: [number, number],
  text: string,
  side: "before" | "after" | null = null,
): ChatContextItem {
  const where = ref.source === "repo" ? ref.path : ref.name;
  const position =
    ref.source === "repo"
      ? { path: ref.path, read: ref.read }
      : ref.source === "attachment"
        ? { attachment_id: ref.attachmentId }
        : { artifact_id: ref.artifactId, version: ref.version };
  const key =
    ref.source === "repo"
      ? `${ref.read}/${ref.path}`
      : ref.source === "attachment"
        ? ref.attachmentId
        : `${ref.artifactId}@${ref.version}`;
  return {
    kind: "snippet",
    id: `${ref.source}:${key}#${lines[0]}-${lines[1]}`.slice(0, 200),
    label: locationLabel(where, lines).slice(0, 200),
    snippet: {
      source: ref.source,
      ...position,
      lines,
      ...(side ? { side } : {}),
      preview: squash(text),
    },
  } as ChatContextItem;
}


export function addSnippetToChat(item: ChatContextItem): boolean {
  const ok = addToComposer([item]);
  if (!ok) toast.info(fv.openChatFirst());
  return ok;
}
