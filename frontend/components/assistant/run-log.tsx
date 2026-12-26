"use client";

import { ChevronDown, Search, Wrench } from "lucide-react";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { pe } from "@/lib/assistant/page-edit-text";
import {
  cardRepairMessage,
  clearedOf,
  filterLog,
  logEntries,
  usersOf,
  type LogEntry,
} from "@/lib/assistant/run-status";
import { t } from "@/lib/assistant/text";
import type { PageStatus } from "@/lib/data-app";
import { cn } from "@/lib/utils";

type Level = "all" | LogEntry["level"];

const DOT: Record<LogEntry["level"], string> = {
  error: "bg-destructive",
  empty: "bg-amber-500",
  info: "bg-emerald-500",
};


function detailOf(entry: LogEntry, status: PageStatus): string {
  if (entry.card) {
    if (entry.card.state === "error") return entry.card.message;
    if (entry.card.state === "empty") return pe.logCardEmpty();
    return entry.card.state === "loading" ? pe.logLoading() : pe.logReady();
  }
  const query = entry.query!;
  const state =
    query.state === "loading"
      ? t.runStatusFetching()
      : query.state === "error"
        ? `${t.runStatusQueryFailed()}：${query.error}`
        : t.runStatusRows(query.rows ?? 0);
  const users = usersOf(status, query.name);
  return [
    state,
    query.ms !== null ? t.runStatusMs(Math.round(query.ms)) : "",
    users.length ? t.runStatusUsedBy(users.join("、")) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}






export function RunLog({
  status,
  open,
  onOpen,
  onRepair,
}: {

  status: PageStatus | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  onRepair?: (message: string) => void;
}) {
  const [level, setLevel] = useState<Level>("all");
  const [text, setText] = useState("");
  const [cleared, setCleared] = useState<Map<string, string>>();
  const entries = useMemo(() => (status ? logEntries(status) : []), [status]);
  const shown = filterLog(entries, level, text, cleared);
  const errors = entries.filter((entry) => entry.level === "error").length;
  const count = (which: Level) =>
    which === "all" ? entries.length : entries.filter((entry) => entry.level === which).length;
  return (
    <section
      className="bg-background flex min-h-0 shrink-0 flex-col border-t"
      aria-label={pe.log()}
      data-slot="run-log"
      data-open={open || undefined}
    >
      <button
        type="button"
        className="hover:bg-muted/50 flex h-8 shrink-0 items-center gap-2 px-3 text-xs"
        aria-expanded={open}
        title={pe.logToggle()}
        data-action="toggle-run-log"
        onClick={() => onOpen(!open)}
      >
        <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
        <span className="font-medium">{pe.log()}</span>
        {errors ? (
          <Badge
            variant="destructive"
            className="h-4 px-1.5 text-[10px]"
            data-slot="run-log-errors"
          >
            {pe.logErrors(errors)}
          </Badge>
        ) : null}
        <span className="text-muted-foreground ml-auto tabular-nums">{entries.length}</span>
      </button>
      {open ? (
        <div className="flex h-52 min-h-0 flex-col border-t">
          <div className="flex items-center gap-2 px-3 py-1.5">
            <Tabs value={level} onValueChange={(value) => setLevel(value as Level)}>
              <TabsList className="h-7">
                {(["all", "error", "empty", "info"] as const).map((which) => (
                  <TabsTrigger
                    key={which}
                    value={which}
                    className="px-2 text-xs"
                    data-level={which}
                  >
                    {
                      {
                        all: pe.logAll(),
                        error: pe.logError(),
                        empty: pe.logEmpty(),
                        info: pe.logInfo(),
                      }[which]
                    }
                    <span className="text-muted-foreground tabular-nums">{count(which)}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <InputGroup className="ml-auto h-7 max-w-48">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                value={text}
                placeholder={pe.logFilter()}
                className="text-xs"
                data-slot="run-log-filter"
                onChange={(event) => setText(event.target.value)}
              />
            </InputGroup>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={!shown.length}
              data-action="clear-run-log"
              onClick={() => setCleared(clearedOf(entries))}
            >
              {pe.logClear()}
            </Button>
          </div>
          <ul className="min-h-0 flex-1 overflow-auto border-t font-mono text-xs" role="log">
            {shown.length ? (
              shown.map((entry) => (
                <li
                  key={entry.key}
                  className="flex items-start gap-2 border-b px-3 py-1.5 last:border-b-0"
                  data-entry={entry.key}
                  data-level={entry.level}
                >
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", DOT[entry.level])} />
                  <span
                    className="w-28 shrink-0 truncate font-sans font-medium"
                    title={entry.title}
                  >
                    {entry.title}
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 break-words",
                      entry.level === "error" ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {status ? detailOf(entry, status) : ""}
                  </span>
                  {entry.level === "error" && entry.card && onRepair ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="shrink-0 font-sans"
                      data-action="repair-entry"
                      onClick={() => onRepair(cardRepairMessage(entry.card!))}
                    >
                      <Wrench data-icon="inline-start" />
                      {pe.logFix()}
                    </Button>
                  ) : null}
                </li>
              ))
            ) : (
              <li className="text-muted-foreground px-3 py-3 font-sans" data-slot="run-log-empty">
                {status ? pe.logNone() : t.runStatusNone()}
              </li>
            )}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
