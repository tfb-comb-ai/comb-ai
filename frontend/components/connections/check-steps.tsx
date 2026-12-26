"use client";

import Link from "next/link";
import { CircleCheck, CircleMinus, CircleX, TriangleAlert } from "lucide-react";

import { translate } from "@/i18n/runtime";
import type { ConnectionCheck } from "@/lib/contracts.gen";

type Step = NonNullable<ConnectionCheck["steps"]>[number];

const ICONS: Record<Step["status"], React.ReactNode> = {
  ok: <CircleCheck className="text-success size-3.5 shrink-0" />,
  failed: <CircleX className="text-destructive size-3.5 shrink-0" />,
  warning: <TriangleAlert className="size-3.5 shrink-0 text-amber-600" />,
  skipped: <CircleMinus className="text-muted-foreground size-3.5 shrink-0" />,
};

function detail(step: Step): string {
  const message = step.message ?? "";
  if (step.status === "skipped") return translate("common:connectionCheck.skipped");
  if (step.status === "ok" && step.key === "databases")
    return translate("common:connectionCheck.databasesCount", { count: Number(message) });
  if (step.status === "ok" && step.key === "tables")
    return translate("common:connectionCheck.tablesCount", { count: Number(message) });
  return step.key === "connect" && step.status === "ok" ? message.slice(0, 80) : message;
}


export function CheckSteps({ steps }: { steps: Step[] }) {
  return (
    <ul className="flex flex-col gap-1 text-xs" data-testid="check-steps">
      {steps.map((step) => (
        <li
          key={step.key}
          className="flex items-start gap-1.5"
          data-step={step.key}
          data-status={step.status}
        >
          {ICONS[step.status]}
          <span className="shrink-0 font-medium">
            {translate(`common:connectionCheck.step.${step.key}`)}
            {!step.mandatory && (
              <span className="text-muted-foreground font-normal">
                {" "}
                {translate("common:connectionCheck.optional")}
              </span>
            )}
          </span>
          <span className="text-muted-foreground min-w-0 break-all">{detail(step)}</span>
          {step.link && (
            <Link className="text-primary shrink-0 hover:underline" href={step.link}>
              {translate("common:connectionCheck.fix")}
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
