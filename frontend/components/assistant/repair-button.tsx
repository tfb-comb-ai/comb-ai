"use client";

import { Wrench } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { useAskAiAvailable } from "@/lib/assistant/ask-ai-actions";
import { dock } from "@/lib/assistant/dock-store";
import { t } from "@/lib/assistant/edit-text";
import { repairMessage, type RepairIssue } from "@/lib/assistant/repair-message";






export function RepairButton({
  kind,
  code,
  label,
  issues,
  canEdit,
  className,
}: {
  kind: "model" | "dataset";
  code: string;
  label: string;
  issues: RepairIssue[];
  canEdit: boolean;
  className?: string;
}) {
  useLocale();
  const available = useAskAiAvailable();
  const message = repairMessage(kind, code, issues);
  if (!canEdit || !available || !message) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={className}
      data-slot="repair-button"
      onClick={() =>
        dock.ask({
          item: { kind: kind === "model" ? "semantic_model" : "dataset", id: code, label },
          suggestions: [message],
        })
      }
    >
      <Wrench /> {t.repairButton()}
    </Button>
  );
}
