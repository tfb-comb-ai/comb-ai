"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import {
  Braces,
  History,
  ListTree,
  Settings,
  ShieldAlert,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type RailKey = "outline" | "trigger" | "variables" | "error" | "settings";

const ITEMS: { key: RailKey; label: string; icon: LucideIcon }[] = [
  {
    key: "outline",
    get label() {
      return translate("host:m_99c21e9991d3");
    },
    icon: ListTree,
  },
  {
    key: "trigger",
    get label() {
      return translate("host:m_35a4e49d3467");
    },
    icon: Zap,
  },
  {
    key: "variables",
    get label() {
      return translate("host:m_a772fa4ebe36");
    },
    icon: Braces,
  },
  {
    key: "error",
    get label() {
      return translate("host:m_c0a31374c42c");
    },
    icon: ShieldAlert,
  },
  {
    key: "settings",
    get label() {
      return translate("host:m_df3d58c7d84b");
    },
    icon: Settings,
  },
];

interface Props {
  active: RailKey | null;
  onSelect: (key: RailKey | null) => void;
  historyOpen: boolean;
  onToggleHistory: () => void;
}







export function Rail({ active, onSelect, historyOpen, onToggleHistory }: Props) {
  const { locale: uiLocale } = useLocale();

  return (
    <div
      data-slot="workspace-rail"
      className="bg-card flex w-12 shrink-0 flex-col items-center gap-1 border-r py-2"
    >
      {ITEMS.map((item) => (
        <Tooltip key={item.key}>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={item.label}
              aria-pressed={active === item.key}
              className={cn(
                "size-8",
                active === item.key && "bg-sidebar-accent text-sidebar-accent-foreground",
              )}
              onClick={() => onSelect(active === item.key ? null : item.key)}
            >
              <item.icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">
            {localizedRecordField(item, "label", uiLocale)}
          </TooltipContent>
        </Tooltip>
      ))}

      <div className="flex-1" />

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={translate("host:m_37cdec47bd12")}
            aria-pressed={historyOpen}
            className={cn(
              "size-8",
              historyOpen && "bg-sidebar-accent text-sidebar-accent-foreground",
            )}
            onClick={onToggleHistory}
          >
            <History />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{translate("host:m_37cdec47bd12")}</TooltipContent>
      </Tooltip>
    </div>
  );
}
