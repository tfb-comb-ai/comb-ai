"use client";

import { ChevronDown, GitBranchPlus } from "lucide-react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useLocale } from "@/i18n/provider";
import type { Carried } from "@/lib/assistant/carried";
import { t } from "@/lib/assistant/text";





export function CarriedCard({ carried }: { carried: Carried }) {
  const { locale: uiLocale } = useLocale();
  return (
    <Collapsible className="text-muted-foreground w-full text-xs" data-slot="carried-summary">
      <CollapsibleTrigger className="hover:text-foreground group flex items-center gap-1.5">
        <GitBranchPlus className="size-3.5" />
        <span>{carried.title ? t.carriedFrom(carried.title) : t.carriedSummary()}</span>
        <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="bg-muted/40 mt-1 rounded-md border p-2 whitespace-pre-wrap">
          {carried.summary}
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}
