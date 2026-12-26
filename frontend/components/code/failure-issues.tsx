"use client";






import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { kindLabel } from "@/components/code/preflight-summary";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLocale } from "@/i18n/provider";
import type { CodeFailureIssue } from "@/lib/contracts.gen";
import { failureText as text } from "@/lib/failure-text";
import {
  groupFailureIssues,
  type IssueEntry,
  type IssueGroup,
  type IssueSection,
} from "@/lib/failure-issues";
import { cn } from "@/lib/utils";

const MEMBER_LABEL = {
  dimension: text.dimension,
  measure: text.measure,
  segment: text.segment,
};

function sectionLabel(section: IssueSection): string {
  if (section.kind === "cube") return text.cube(section.name);
  if (section.kind === "view") return text.view(section.name);
  return section.name;
}

function groupLabel(group: IssueGroup): string {
  const kind = kindLabel(group.resourceKind);
  return group.resourceName
    ? text.resourceNamed(kind, group.resourceName, group.resourceCode)
    : `${kind} ${group.resourceCode}`;
}

function Fold({
  label,
  count,
  className,
  children,
}: {
  label: string;
  count: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <details open className={cn("group", className)}>
      <summary className="flex cursor-pointer list-none items-center gap-1 py-0.5 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="text-muted-foreground size-3 shrink-0 transition-transform group-open:rotate-90" />
        <span className="min-w-0 break-all">{label}</span>
        <span className="text-muted-foreground shrink-0 tabular-nums">({count})</span>
      </summary>
      {children}
    </details>
  );
}

function Entry({ entry }: { entry: IssueEntry }) {
  const member = entry.memberKind ? MEMBER_LABEL[entry.memberKind](entry.member ?? "") : "";
  return (
    <li className="py-0.5" data-testid="failure-issue" data-code={entry.code}>
      {member && <div className="font-medium break-all">{member}</div>}
      <div className="text-destructive break-words">
        {entry.where && <code className="text-muted-foreground mr-1">{entry.where}</code>}
        {entry.message}
      </div>
      {entry.views.length > 0 && (
        <div className="text-muted-foreground break-all">{text.usedBy(entry.views.join(", "))}</div>
      )}
    </li>
  );
}

export function FailureIssueTree({
  issues,
  className,
}: {
  issues: readonly CodeFailureIssue[];
  className?: string;
}) {
  useLocale();
  return (
    <div
      className={cn("max-h-[60vh] overflow-auto text-xs", className)}
      data-testid="failure-issue-tree"
    >
      {groupFailureIssues(issues).map((group) => (
        <Fold
          key={`${group.resourceKind}:${group.resourceCode}`}
          label={groupLabel(group)}
          count={group.count}
          className="font-medium"
        >
          <div className="ml-3 border-l pl-2 font-normal">
            {group.sections.map((section) =>
              section.name ? (
                <Fold
                  key={`${section.kind}:${section.name}`}
                  label={sectionLabel(section)}
                  count={section.entries.length}
                >
                  <ul className="ml-3 border-l pl-2">
                    {section.entries.map((entry, index) => (
                      <Entry key={index} entry={entry} />
                    ))}
                  </ul>
                </Fold>
              ) : (
                <ul key={`${section.kind}:`}>
                  {section.entries.map((entry, index) => (
                    <Entry key={index} entry={entry} />
                  ))}
                </ul>
              ),
            )}
          </div>
        </Fold>
      ))}
    </div>
  );
}





export function FailureDetails({
  error,
  issues,
  className,
}: {
  error?: string;
  issues?: readonly CodeFailureIssue[];
  className?: string;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  if (!issues?.length && !error) return null;
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className={className}
        data-testid="failure-details"
        onClick={() => setOpen(true)}
      >
        {text.viewDetails()}
      </Button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent
            className="flex max-h-[85vh] flex-col gap-3 overflow-hidden sm:max-w-2xl"
            data-testid="failure-dialog"
          >
            <DialogHeader>
              <DialogTitle>{text.detailsTitle()}</DialogTitle>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-auto">
              {issues?.length ? (
                <FailureIssueTree issues={issues} className="max-h-none overflow-visible" />
              ) : (
                <p className="text-xs break-words whitespace-pre-wrap">{error}</p>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
