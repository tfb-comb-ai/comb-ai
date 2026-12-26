"use client";

import { MoreHorizontal } from "lucide-react";

import { ReportKindIcon, reportKindLabel } from "@/components/explorers/report-kind";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { ReportResource } from "@/lib/report-code";





export function UndeployedReports({
  items,
  canEdit,
  onOpen,
  onRename,
  onDelete,
}: {
  items: readonly { id: string; resource: ReportResource }[];
  canEdit: boolean;
  onOpen: (id: string) => void;
  onRename: (resource: ReportResource) => void;
  onDelete: (resource: ReportResource) => void;
}) {
  useLocale();
  if (!items.length) return null;
  return (
    <div className="min-w-0 space-y-1 p-3 pb-0 sm:p-4 sm:pb-0">
      <p className="text-muted-foreground text-xs">
        {translate("common:codeRepo.reports.undeployedTitle")}
      </p>
      {items.map(({ id, resource }) => (
        <div
          key={id}
          data-undeployed-report={id}
          className="flex min-w-0 items-center gap-2 rounded-md border px-2 py-1.5"
        >
          <ReportKindIcon item={{ kind: resource.kind, chart_type: null }} />
          <button
            className="min-w-0 flex-1 truncate text-left hover:underline"
            title={resource.directory}
            onClick={() => onOpen(id)}
          >
            {resource.name}
          </button>
          <span className="text-muted-foreground shrink-0 text-xs">
            {reportKindLabel(resource.kind)}
          </span>
          <Badge variant="outline" className="shrink-0 text-xs">
            {translate("common:codeRepo.reports.undeployed")}
          </Badge>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                className="size-11 shrink-0 sm:size-8"
                aria-label={translate("host:m_762059f0790c") + resource.name}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onOpen(id)}>
                {translate("host:m_c771248e511f")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canEdit} onSelect={() => onRename(resource)}>
                {translate("host:m_0d0cbac2eee5")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canEdit} onSelect={() => onDelete(resource)}>
                {translate("host:m_2f9daa828907")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ))}
    </div>
  );
}
