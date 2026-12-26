"use client";

import { toast } from "sonner";

import { Copy } from "@/components/icons/animated";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { copyToClipboard } from "@/lib/assistant/clipboard";
import { cn } from "@/lib/utils";


export function CodeValue({
  code,
  id,
  className,
}: {
  code: string | null | undefined;
  id?: string;
  className?: string;
}) {
  useLocale();
  if (!code)
    return (
      <p id={id} data-code-value="" className={cn("text-muted-foreground text-sm", className)}>
        {translate("host:m_0527a383af1e")}
      </p>
    );
  return (
    <span
      id={id}
      data-code-value={code}
      className={cn(
        "figure inline-flex max-w-full min-w-0 items-center gap-1.5 text-sm",
        className,
      )}
    >
      <span className="min-w-0 break-all">{code}</span>
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground shrink-0"
        aria-label={translate("host:m_e7de4460793b")}
        onClick={async (event) => {
          event.stopPropagation();
          if (await copyToClipboard(code)) toast.success(translate("host:m_e6c5f573a34d"));
        }}
      >
        <Copy className="size-3.5" />
      </button>
    </span>
  );
}
