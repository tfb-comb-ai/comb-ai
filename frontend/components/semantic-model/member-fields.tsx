"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";

import { worstSeverity } from "@/components/semantic-model/issues-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import type { SemanticModelDraft, SemanticModelIssue } from "@/lib/contracts.gen";
import { IDENTIFIER, objects } from "@/lib/semantic-model";
import { exposedMembers } from "@/lib/semantic-view";
import { cn } from "@/lib/utils";



const DOT = { error: "bg-destructive", warning: "bg-warning", info: "bg-muted-foreground" };
export function SeverityDot({ issues }: { issues: SemanticModelIssue[] }) {
  const { locale: uiLocale } = useLocale();

  const worst = worstSeverity(issues);
  if (!worst) return null;
  const text = issues.map((issue) => issue.message).join("\n");
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cn("inline-block size-1.5 shrink-0 rounded-full", DOT[worst])}
    />
  );
}


export function renameImpact(before: SemanticModelDraft, after: SemanticModelDraft): string[] {
  const nextViews = objects(after.native?.views);
  return objects(before.native?.views).flatMap((view, i) => {
    const next = nextViews[i] ?? {};
    const paths = objects(next.cubes);
    const now = exposedMembers(after, next).members;
    return [
      ...objects(view.cubes).flatMap((path, j) =>
        paths[j] && paths[j].join_path !== path.join_path
          ? [
              translate("host:m_f4a0f3ccdc11", {
                v0: view.name,
                v1: path.join_path,
                v2: paths[j].join_path,
              }),
            ]
          : [],
      ),
      ...exposedMembers(before, view).members.flatMap((member, j) =>
        now[j] && now[j].exposed !== member.exposed
          ? [`${view.name}.${member.exposed} → ${view.name}.${now[j].exposed}`]
          : [],
      ),
    ];
  });
}

export type PendingRename = { lines: string[]; commit: () => void };

export function RenameConfirm({
  pending,
  onClose,
}: {
  pending: PendingRename | null;
  onClose: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <AlertDialog open={!!pending} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{translate("host:m_b1e24fa49ac2")}</AlertDialogTitle>
          <AlertDialogDescription> {translate("host:m_ed4d72bc2b3c")} </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="bg-muted max-h-48 overflow-auto rounded-md p-2 font-mono text-xs">
          {pending?.lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              pending?.commit();
              onClose();
            }}
          >
            {" "}
            {translate("host:m_3618e327563f")}{" "}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}





export function IdentifierInput({
  value,
  label,
  id,
  disabled,
  validate,
  onCommit,
}: {
  value: string;
  label: string;
  id?: string;
  disabled: boolean;
  validate: (text: string) => string;
  onCommit: (text: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [text, setText] = useState(value);
  const [error, setError] = useState("");
  const reset = () => {
    setText(value);
    setError("");
  };
  const commit = () => {
    const next = text.trim();
    if (next === value) return reset();
    const problem = IDENTIFIER.test(next) ? validate(next) : translate("host:m_d2fc7b4cb788");
    if (problem) return setError(problem);
    reset();
    onCommit(next);
  };
  return (
    <div className="min-w-0 flex-1">
      <Input
        id={id}
        size="sm"
        aria-label={label}
        aria-invalid={!!error || undefined}
        className="h-7 font-mono"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {


            e.preventDefault();
            commit();
          }
          if (e.key === "Escape") reset();
        }}
      />
      {error ? (
        <p role="alert" className="text-destructive mt-0.5 text-[11px] leading-tight">
          {error}
        </p>
      ) : null}
    </div>
  );
}
