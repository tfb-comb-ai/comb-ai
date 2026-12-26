"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { RollingCount } from "@/components/motion";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { ChevronUp, CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";

import { RepairButton } from "@/components/assistant/repair-button";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import type { SemanticModelIssue } from "@/lib/contracts.gen";
import { t } from "@/lib/model-editor-text";
import { cn } from "@/lib/utils";

type Severity = SemanticModelIssue["severity"];

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const SEVERITY: Record<Severity, { icon: typeof Info; className: string; label: string }> = {
  error: {
    icon: CircleAlert,
    className: "text-destructive",
    get label() {
      return translate("host:m_0bc1fb72ae1b");
    },
  },
  warning: {
    icon: TriangleAlert,
    className: "text-warning",
    get label() {
      return translate("host:m_a8b7a4480407");
    },
  },
  info: {
    icon: Info,
    className: "text-muted-foreground",
    get label() {
      return translate("host:m_f56c6c82203b");
    },
  },
};


export function issuesAt(issues: SemanticModelIssue[], prefix: string[]): SemanticModelIssue[] {
  return issues.filter((issue) => prefix.every((part, index) => issue.path[index] === part));
}

export function worstSeverity(issues: SemanticModelIssue[]): Severity | null {
  return issues.reduce<Severity | null>(
    (worst, issue) =>
      worst === null || RANK[issue.severity] < RANK[worst] ? issue.severity : worst,
    null,
  );
}

const bySeverity = (issues: SemanticModelIssue[]) =>
  [...issues].sort((a, b) => RANK[a.severity] - RANK[b.severity]);
const count = (issues: SemanticModelIssue[], severity: Severity) =>
  issues.filter((issue) => issue.severity === severity).length;


function groupByOwner(issues: SemanticModelIssue[]): [string, SemanticModelIssue[]][] {
  const groups = new Map<string, SemanticModelIssue[]>();
  for (const issue of bySeverity(issues)) {
    const key = owner(issue.path);
    groups.set(key, [...(groups.get(key) ?? []), issue]);
  }
  return [...groups];
}


function owner(path: string[]): string {
  const [root, name, section, target] = path;
  if (root === "cubes" && name !== undefined)
    return section === "joins" && target !== undefined
      ? translate("host:m_c9e070359d39", { v0: name, v1: target })
      : translate("host:m_dcc9ffe5e7a7", { v0: name });
  if (root === "views" && name !== undefined) return translate("host:m_576dfaddc9fb", { v0: name });
  return translate("host:m_c98e118e0a43");
}

function IssueRow({
  issue,
  onLocate,
}: {
  issue: SemanticModelIssue;
  onLocate?: (path: string[]) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const meta = SEVERITY[issue.severity];
  const body = (
    <>
      <meta.icon className={cn("mt-0.5 size-3.5 shrink-0", meta.className)} />
      <span className="min-w-0 flex-1 leading-snug break-words">
        <span className="sr-only">{localizedRecordField(meta, "label", uiLocale)}：</span>
        {issue.message}
      </span>
    </>
  );
  const className = "flex w-full items-start gap-1.5 rounded px-2 py-1 text-left text-xs";
  return onLocate ? (
    <button
      type="button"
      className={cn(className, "hover:bg-accent")}
      title={issue.code}
      onClick={() => onLocate(issue.path)}
    >
      {body}
    </button>
  ) : (
    <div className={className} title={issue.code}>
      {body}
    </div>
  );
}


export function IssueList({
  issues,
  onLocate,
  empty,
}: {
  issues: SemanticModelIssue[];
  onLocate?: (path: string[]) => void;
  empty?: string;
}) {
  const { locale: uiLocale } = useLocale();

  if (!issues.length)
    return empty ? <p className="text-muted-foreground px-2 py-1 text-xs">{empty}</p> : null;
  return (
    <ul className="flex flex-col">
      {bySeverity(issues).map((issue, index) => (
        <li key={`${issue.code}:${issue.path.join("/")}:${index}`}>
          <IssueRow issue={issue} onLocate={onLocate} />
        </li>
      ))}
    </ul>
  );
}





export function IssuesBadge({
  issues,
  checking,
  error,
  onLocate,
  repair,
}: {
  issues: SemanticModelIssue[];
  checking: boolean;
  error?: string;
  onLocate: (path: string[]) => void;

  repair?: { code: string; label: string; canEdit: boolean };
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(false);
  const errors = count(issues, "error");
  const warnings = count(issues, "warning");
  const infos = count(issues, "info");
  const groups = groupByOwner(issues);
  const summary = error
    ? translate("host:m_7976219ecd84", { v0: error })
    : translate("host:m_71bce4f1373c", { v0: errors, v1: warnings, v2: infos });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2" aria-label={summary}>
          {checking && <Spinner className="size-3.5" aria-hidden />}
          {error ? (
            <span className="text-destructive flex items-center gap-1">
              <CircleAlert className="size-3.5" /> {translate("host:m_78fc411a3ba9")}{" "}
            </span>
          ) : errors || warnings ? (
            <>
              {errors > 0 && (
                <span className="text-destructive flex items-center gap-0.5 tabular-nums">
                  <CircleAlert className="size-3.5" />
                  <RollingCount value={errors} />
                </span>
              )}
              {warnings > 0 && (
                <span className="text-warning flex items-center gap-0.5 tabular-nums">
                  <TriangleAlert className="size-3.5" />
                  <RollingCount value={warnings} />
                </span>
              )}
            </>
          ) : checking ? (
            <span className="text-muted-foreground">{translate("host:m_20f99990c722")}</span>
          ) : (
            <span className="text-muted-foreground flex items-center gap-1">
              <CircleCheck className="size-3.5" /> {translate("host:m_1ec975ba1baa")}{" "}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 gap-0 p-0">
        <div className="text-muted-foreground flex items-center gap-2 border-b px-3 py-2 text-xs">
          <span className="text-foreground font-medium">{translate("host:m_33a8618cb671")}</span>
          <span>
            {" "}
            {translate("host:m_0bc1fb72ae1b")} {errors} {translate("host:m_2c1dbd79f427")}{" "}
            {warnings} {translate("host:m_0189e073aab5")} {infos}
          </span>
          {checking && (
            <Spinner className="ml-auto size-3.5" aria-label={translate("host:m_20f99990c722")} />
          )}
          {repair ? (
            <RepairButton
              kind="model"
              code={repair.code}
              label={repair.label}
              canEdit={repair.canEdit}
              className="ml-auto h-6 px-2 text-xs"
              issues={issues.map((i) => ({
                path: i.path.join("/"),
                message: i.message,
                severity: i.severity,
              }))}
            />
          ) : null}
        </div>
        {error && (
          <p className="text-destructive border-b px-3 py-2 text-xs">
            {" "}
            {translate("host:m_b3a05416e9de")}
            {error}
            {issues.length ? translate("host:m_40b9addd7758") : ""}
          </p>
        )}
        {issues.length ? (
          <div className="max-h-96 overflow-auto py-1">
            {groups.map(([label, items]) => (
              <section key={label} aria-label={label} className="px-1 py-1">
                <h3 className="text-muted-foreground px-2 py-0.5 text-[11px] font-medium">
                  {label}
                </h3>
                <IssueList
                  issues={items}
                  onLocate={(path) => {
                    setOpen(false);
                    onLocate(path);
                  }}
                />
              </section>
            ))}
          </div>
        ) : error ? null : (
          <p className="text-muted-foreground px-3 py-4 text-center text-xs">
            {checking ? translate("host:m_e8b970bc3e05") : translate("host:m_32213f0866b1")}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}






export function ProblemsBar({
  issues,
  checking,
  error,
  onLocate,
}: {
  issues: SemanticModelIssue[];
  checking: boolean;
  error?: string;
  onLocate: (path: string[]) => void;
}) {
  const { locale: uiLocale } = useLocale();
  const [open, setOpen] = useState(false);
  const errors = count(issues, "error");
  const warnings = count(issues, "warning");
  const infos = count(issues, "info");
  return (
    <section
      aria-label={translate("host:m_33a8618cb671")}
      className="bg-card shrink-0 border-t text-xs"
    >
      <button
        type="button"
        aria-expanded={open}
        className="hover:bg-accent/50 flex h-7 w-full items-center gap-3 px-3 text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronUp
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-180")}
          aria-hidden
        />
        <span className="font-medium">{translate("host:m_33a8618cb671")}</span>
        {error ? (
          <span className="text-destructive truncate">
            {translate("host:m_7976219ecd84", { v0: error })}
          </span>
        ) : issues.length ? (
          <>
            <span className={cn("flex items-center gap-1", errors && "text-destructive")}>
              <CircleAlert className="size-3.5" aria-hidden />
              {t.errorCount(errors)}
            </span>
            <span className={cn("flex items-center gap-1", warnings && "text-warning")}>
              <TriangleAlert className="size-3.5" aria-hidden />
              {t.warningCount(warnings)}
            </span>
            <span className="text-muted-foreground flex items-center gap-1">
              <Info className="size-3.5" aria-hidden />
              {t.infoCount(infos)}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground flex items-center gap-1">
            <CircleCheck className="size-3.5" aria-hidden />
            {checking ? translate("host:m_20f99990c722") : translate("host:m_1ec975ba1baa")}
          </span>
        )}
        {checking ? <Spinner className="ml-auto size-3.5" aria-hidden /> : null}
      </button>
      {open && issues.length ? (
        <div className="max-h-48 overflow-auto border-t py-1">
          {groupByOwner(issues).map(([label, items]) => (
            <section key={label} aria-label={label} className="px-1 py-0.5">
              <h3 className="text-muted-foreground px-2 py-0.5 text-[11px] font-medium">{label}</h3>
              <IssueList issues={items} onLocate={onLocate} />
            </section>
          ))}
        </div>
      ) : null}
    </section>
  );
}
