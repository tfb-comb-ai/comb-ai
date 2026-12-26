"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ChevronDown } from "lucide-react";
import { Copy } from "@/components/icons/animated";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { translate } from "@/i18n/runtime";
import type { JobLogEntry } from "@/lib/contracts.gen";
import { getDisplayTimezone } from "@/lib/format";
import { cn } from "@/lib/utils";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:semanticServer.cluster.job.log.${key}`, params);


const FOLLOW_PX = 24;

function clock(at: string): string {
  const time = new Date(at);
  if (Number.isNaN(time.getTime())) return "--:--:--";
  try {
    return time.toLocaleTimeString("en-GB", { hour12: false, timeZone: getDisplayTimezone() });
  } catch {
    return time.toLocaleTimeString("en-GB", { hour12: false });
  }
}


export function JobLog({ log, defaultOpen }: { log: JobLogEntry[]; defaultOpen: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [behind, setBehind] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [log.length]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX;
    setBehind(!following.current);
  };
  const jump = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const copy = async () => {
    const text = log.map(
      (entry) => `${entry.at} ${(entry.level ?? "info").toUpperCase()} ${entry.message}`,
    );
    try {
      await navigator.clipboard.writeText(text.join("\n"));
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  return (
    <Collapsible defaultOpen={defaultOpen} data-testid="job-log" className="group/log">
      <div className="flex items-center gap-2">
        <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium">
          <ChevronDown className="size-3.5 transition-transform group-data-[state=closed]/log:-rotate-90" />
          {t("title")}
          <span className="text-muted-foreground font-normal">
            {t("count", { count: log.length })}
          </span>
        </CollapsibleTrigger>
        <div className="ml-auto flex items-center gap-1">
          {behind && (
            <Button variant="ghost" size="xs" onClick={jump}>
              <ArrowDownToLine /> {t("latest")}
            </Button>
          )}
          <Button variant="ghost" size="xs" disabled={!log.length} onClick={() => void copy()}>
            <Copy /> {t("copy")}
          </Button>
        </div>
      </div>
      <CollapsibleContent>
        <div
          ref={box}
          onScroll={onScroll}
          role="log"
          aria-label={t("title")}
          className="bg-muted/50 mt-1 max-h-64 overflow-y-auto rounded-md border p-2 font-mono text-xs leading-relaxed"
        >
          {log.length ? (
            log.map((entry, index) => (
              <div
                key={index}
                data-level={entry.level ?? "info"}
                className={cn(
                  "flex gap-2 break-all",
                  entry.level === "error" && "text-destructive",
                  entry.level === "warn" && "text-amber-700 dark:text-amber-400",
                )}
              >
                <span className="text-muted-foreground shrink-0 tabular-nums">
                  {clock(entry.at)}
                </span>
                <span className="min-w-0 whitespace-pre-wrap">{entry.message}</span>
              </div>
            ))
          ) : (
            <span className="text-muted-foreground">{t("empty")}</span>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
