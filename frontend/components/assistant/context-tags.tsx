"use client";

import { X } from "lucide-react";

import type { ChatContextItem } from "@/lib/assistant.gen";
import { useLocale } from "@/i18n/provider";
import { mergeContext } from "@/lib/assistant/ask-ai";
import { dismissContext, useContextItems } from "@/lib/assistant/context-registry";
import { contextDisplayLabel } from "@/lib/assistant/context-label";
import { t } from "@/lib/assistant/text";





export function ContextTags({
  asked = [],
  onDismissAsked,
  current,
}: {
  asked?: ChatContextItem[];
  onDismissAsked?: (item: ChatContextItem) => void;

  current?: { kind: string; id: string } | null;
}) {
  const { locale: uiLocale } = useLocale();
  const items = mergeContext(useContextItems(), asked);
  if (items.length === 0) return null;
  return (
    <div
      className="mt-2 flex flex-wrap gap-1.5"
      role="group"
      aria-label={t.pageContext()}
      data-slot="context-tags"
    >
      {items.map((item) => {
        const label = contextDisplayLabel(item);
        return (
          <span
            key={`${item.kind}:${item.id}`}
            className="bg-muted/50 text-foreground inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
            data-slot="context-tag"
          >
            <span
              className="truncate"

              title={
                item.element
                  ? `${label}（${item.element.path}）`
                  : `${label}（${item.kind}: ${item.id}）`
              }
            >
              {label}
            </span>
            {current?.kind === item.kind && current.id === item.id ? (
              <span
                className="bg-background text-muted-foreground shrink-0 rounded px-1 text-[10px]"
                data-slot="context-tag-current"
              >
                {t.contextCurrent()}
              </span>
            ) : null}
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground shrink-0 rounded-full"
              aria-label={t.removeContext(label)}
              title={t.removeContext(label)}
              onClick={() =>
                asked.some((a) => a.kind === item.kind && a.id === item.id)
                  ? onDismissAsked?.(item)
                  : dismissContext(item)
              }
            >
              <X className="size-3" />
            </button>
          </span>
        );
      })}
    </div>
  );
}
