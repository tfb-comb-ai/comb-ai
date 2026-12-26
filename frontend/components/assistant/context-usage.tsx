"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { useLocale } from "@/i18n/provider";
import type { SessionContext } from "@/lib/assistant.gen";
import { usagePercent } from "@/lib/assistant/context";
import { useCompactSession } from "@/lib/assistant/hooks";
import { isNothingToCompact } from "@/lib/assistant/compact-error";
import { t } from "@/lib/assistant/text";
import { costText } from "@/lib/assistant/usage";

const RADIUS = 7;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;





export function ContextUsage({
  sessionId,
  context,
  busy,
}: {
  sessionId: string | null;
  context: SessionContext | undefined;
  busy: boolean;
}) {
  const { locale: uiLocale } = useLocale();
  const compact = useCompactSession(sessionId);
  const [keep, setKeep] = useState("");
  if (!context) return null;
  const percent = usagePercent(context.used_tokens, context.window);
  const number = new Intl.NumberFormat(uiLocale, { notation: "compact", maximumFractionDigits: 1 });
  const used = number.format(context.used_tokens);

  const run = () =>
    compact.mutate(keep, {
      onSuccess: (after) => {
        setKeep("");

        if (after.kept_from === context.kept_from) toast.info(t.nothingToCompact());
      },
      onError: (error) =>
        isNothingToCompact(error)
          ? toast.info(t.nothingToCompact())
          : toast.error(t.compactFailed(error.message)),
    });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground gap-1.5 px-1.5 text-xs"
          aria-label={t.contextUsage()}
          title={t.contextUsage()}
        >
          <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden>
            <circle cx="9" cy="9" r={RADIUS} fill="none" strokeWidth="2" className="stroke-muted" />
            <circle
              cx="9"
              cy="9"
              r={RADIUS}
              fill="none"
              strokeWidth="2"
              strokeLinecap="round"
              className="stroke-primary"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={CIRCUMFERENCE * (1 - (percent ?? 0) / 100)}
            />
          </svg>
          <span data-slot="context-percent" className="hidden @[22rem]/composer:inline">
            {percent === null ? used : `${percent}%`}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-3 text-sm">
        <p className="font-medium">{t.contextUsage()}</p>
        <p data-slot="context-used">
          {context.window
            ? t.contextUsed(used, number.format(context.window))
            : t.contextUsedUnknownWindow(used)}
        </p>
        {percent === null ? null : <Progress value={percent} />}
        {context.usage_total && (context.usage_total.input_tokens ?? 0) > 0 ? (
          <p className="text-muted-foreground text-xs" data-slot="session-usage">
            {t.sessionUsage(
              number.format(context.usage_total.input_tokens ?? 0),
              number.format(context.usage_total.output_tokens ?? 0),
            )}
            {costText(context.usage_total)
              ? ` · ${t.usageCost(costText(context.usage_total)!)}`
              : ""}
          </p>
        ) : null}
        <p className="text-muted-foreground text-xs">{t.compactHint()}</p>
        <Input
          aria-label={t.compactKeepLabel()}
          placeholder={t.compactKeepPlaceholder()}
          maxLength={500}
          value={keep}
          onChange={(e) => setKeep(e.target.value)}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || compact.isPending}
          onClick={run}
        >
          {compact.isPending ? t.compacting() : t.compactContext()}
        </Button>
      </PopoverContent>
    </Popover>
  );
}


export function CompactionDivider({ summary }: { summary: string }) {
  const { locale: uiLocale } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground flex w-full items-center gap-3 text-xs"
        data-slot="compaction-divider"
        onClick={() => setOpen(true)}
      >
        <span className="bg-border h-px flex-1" />
        <span>{t.summarizedBefore()}</span>
        <span className="bg-border h-px flex-1" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.conversationSummary()}</DialogTitle>
            <DialogDescription>{t.summaryExplain()}</DialogDescription>
          </DialogHeader>
          <p className="max-h-[60vh] overflow-y-auto text-sm whitespace-pre-wrap">{summary}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}
