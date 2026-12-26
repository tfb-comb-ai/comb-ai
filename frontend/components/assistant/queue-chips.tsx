"use client";

import { Paperclip, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { getLocale } from "@/i18n/runtime";
import { listNames } from "@/lib/assistant/attachments/input";
import type { QueueItem } from "@/lib/assistant/queue";
import type { SteerItem } from "@/lib/assistant/steer";
import { plainText } from "@/lib/assistant/mentions";
import { t } from "@/lib/assistant/text";





export function QueueChips({
  steers = [],
  onWithdraw,
  items,
  paused,
  onRemove,
  onResume,
}: {

  steers?: SteerItem[];
  onWithdraw?: (id: string) => void;
  items: QueueItem[];
  paused: boolean;
  onRemove: (id: string) => void;
  onResume: () => void;
}) {
  const { locale: uiLocale } = useLocale();
  if (items.length === 0 && steers.length === 0) return null;
  return (
    <div className="mt-2 space-y-1" data-slot="queue-chips">
      {steers.map((item) => (
        <div
          key={item.id}
          className="bg-primary/5 border-primary/20 flex items-center gap-2 rounded-md border px-2 py-1 text-sm"
          data-slot="steer-chip"
        >
          <span className="text-primary shrink-0 text-xs">{t.steerPending()}</span>
          <span className="min-w-0 flex-1 truncate">{plainText(item.text)}</span>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t.withdrawSteer()}
            title={t.withdrawSteer()}
            onClick={() => onWithdraw?.(item.id)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      ))}
      {paused ? (
        <div className="text-muted-foreground flex items-center justify-between text-xs">
          <span>{t.queuePaused()}</span>
          <Button type="button" size="xs" variant="outline" onClick={onResume}>
            {t.resumeSending()}
          </Button>
        </div>
      ) : null}
      {items.map((item) => (
        <div
          key={item.id}
          className="bg-muted/50 flex items-center gap-2 rounded-md border px-2 py-1 text-sm"
          data-slot="queue-chip"
        >
          <span className="text-muted-foreground shrink-0 text-xs">{t.queued()}</span>
          <span className="min-w-0 flex-1 truncate">
            {plainText(item.text) ||
              listNames(
                item.attachments.map((a) => a.name),
                getLocale(),
              )}
          </span>
          {item.attachments.length ? (
            <span
              className="text-muted-foreground flex shrink-0 items-center gap-0.5 text-xs"
              title={t.withAttachments(item.attachments.length)}
            >
              <Paperclip className="size-3" />
              {item.attachments.length}
            </span>
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t.removeQueued()}
            title={t.removeQueued()}
            onClick={() => onRemove(item.id)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      ))}
    </div>
  );
}
