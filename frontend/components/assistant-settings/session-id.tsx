"use client";

import { toast } from "sonner";

import { copyToClipboard } from "@/lib/assistant/clipboard";
import { t } from "@/lib/assistant/text";





export function SessionId({ id, short = false }: { id: string; short?: boolean }) {
  return (
    <span
      role="button"
      tabIndex={0}
      className="text-muted-foreground hover:text-foreground shrink-0 cursor-pointer font-mono text-xs"
      title={`${t.copySessionId()}：${id}`}
      aria-label={`${t.sessionIdLabel()} ${id}`}
      data-slot="session-id"
      onClick={(event) => {
        event.stopPropagation();
        void copyToClipboard(id).then((ok) => ok && toast.success(t.sessionIdCopied()));
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        void copyToClipboard(id).then((ok) => ok && toast.success(t.sessionIdCopied()));
      }}
    >
      {short ? id.slice(0, 8) : id}
    </span>
  );
}
