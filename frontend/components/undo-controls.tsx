"use client";

import { useEffect, useState } from "react";
import { Check, Redo2, Undo2 } from "lucide-react";
import { History } from "@/components/icons/animated";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { translate } from "@/i18n/runtime";
import { MAX_STEPS } from "@/lib/undo-history";
import type { UndoApi } from "@/lib/use-undo-history";
import { cn } from "@/lib/utils";

const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });


function useKeys() {
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)), []);
  return mac ? { undo: "⌘Z", redo: "⇧⌘Z" } : { undo: "Ctrl+Z", redo: "Ctrl+Y" };
}





export function UndoControls({ api, className }: { api: UndoApi; className?: string }) {
  const keys = useKeys();
  const { history } = api;
  const steps = history.steps.map((step, index) => ({ ...step, index })).reverse();
  return (
    <div className={cn("flex items-center", className)} data-slot="undo-controls">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={translate("host:m_c1ddffa2e6d0")}
            disabled={!api.canUndo}
            onClick={api.undo}
          >
            <Undo2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {translate("host:m_c1ddffa2e6d0")} {keys.undo}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={translate("host:m_03717b6f1070")}
            disabled={!api.canRedo}
            onClick={api.redo}
          >
            <Redo2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {translate("host:m_03717b6f1070")} {keys.redo}
        </TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={translate("host:m_b2db0d03bb7d")}
                disabled={history.steps.length < 2}
              >
                <History />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{translate("host:m_b2db0d03bb7d")}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
            {translate("host:m_6d748cc046bc", { v0: MAX_STEPS })}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <div className="max-h-80 overflow-y-auto" role="group">
            {steps.map((step) => {
              const here = step.index === history.index;
              const undone = step.index > history.index;
              return (
                <DropdownMenuItem
                  key={`${step.index}-${step.at}`}
                  data-current={here || undefined}
                  className={cn("gap-2 text-xs", undone && "text-muted-foreground")}
                  onSelect={() => api.jump(step.index)}
                >
                  <Check className={cn("size-3.5 shrink-0", !here && "invisible")} />
                  <span className={cn("min-w-0 flex-1 truncate", undone && "line-through")}>
                    {step.label}
                  </span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">
                    {time(step.at)}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
