"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Copy, CheckDraw } from "@/components/icons/animated";

import { PanelShell } from "@/components/flow/panel-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { WorkflowSummary } from "@/lib/contracts.gen";

const PRESETS: { label: string; cron: string }[] = [
  {
    get label() {
      return translate("host:m_1f121985a008");
    },
    cron: "0 3 * * *",
  },
  {
    get label() {
      return translate("host:m_adf263eca12b");
    },
    cron: "0 * * * *",
  },
  {
    get label() {
      return translate("host:m_0c680893e924");
    },
    cron: "0 6 * * 1",
  },
];







export function TriggerPanel({
  workflowId,
  schedule,
  onChange,
  workflow,
}: {
  workflowId: string;

  schedule: string | null | undefined;
  onChange: (schedule: string | null) => void;

  workflow: WorkflowSummary | undefined;
}) {
  const { locale: uiLocale } = useLocale();

  const [cron, setCron] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => setCron(schedule ?? ""), [schedule]);

  const dirty = (schedule ?? "") !== cron;
  const live = (workflow?.schedule ?? "") === cron.trim();
  const curl = `curl -X POST /api/v1/flows/${workflowId}/run \\\n  -d '{}'`;

  const commit = (next: string) => onChange(next.trim() || null);

  return (
    <PanelShell title={translate("host:m_35a4e49d3467")}>
      <FieldGroup className="p-3">
        <Field>
          <FieldLabel>{translate("host:m_77d2857f48a2")}</FieldLabel>
          <FieldDescription>{translate("common:codeRepo.workflow.manualHint")}</FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="cron">
            {" "}
            {translate("host:m_a9123c249da1")}{" "}
            {schedule ? (
              <Badge variant="secondary" className="h-4 rounded-sm px-1 text-[10px]">
                {" "}
                {translate("host:m_8a4ef3e48e4e")}{" "}
              </Badge>
            ) : null}
          </FieldLabel>
          <div className="flex items-center gap-1.5">
            <Input
              id="cron"
              className="figure h-8"
              placeholder="0 3 * * *"
              value={cron}
              onChange={(e) => setCron(e.target.value)}
              onBlur={() => dirty && commit(cron)}
            />
            {dirty ? (
              <Button size="icon" className="size-8 shrink-0" onClick={() => commit(cron)}>
                <Check />
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1">
            {PRESETS.map((p) => (
              <Button
                key={p.cron}
                variant="outline"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => {
                  setCron(p.cron);
                  commit(p.cron);
                }}
              >
                {localizedRecordField(p, "label", uiLocale)}
              </Button>
            ))}
            {cron ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground h-6 px-2 text-[11px]"
                onClick={() => {
                  setCron("");
                  commit("");
                }}
              >
                {" "}
                {translate("host:m_3fd47edce45b")}{" "}
              </Button>
            ) : null}
          </div>
          <FieldDescription> {translate("host:m_df7143041d07")} </FieldDescription>

          {cron && !live ? (
            <p className="text-destructive text-[11px] leading-snug">
              {translate("common:codeRepo.workflow.scheduleNeedsDeploy")}
            </p>
          ) : null}
        </Field>

        <Field>
          <FieldLabel>{translate("host:m_569de25bca7e")}</FieldLabel>
          <div className="bg-muted/40 relative rounded-sm border p-2">
            <pre className="figure text-[10px] leading-relaxed whitespace-pre-wrap">{curl}</pre>
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-1 right-1 size-6"
              aria-label={translate("host:m_63d90d977348")}
              onClick={() => {
                void navigator.clipboard.writeText(curl);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <CheckDraw className="size-3" /> : <Copy className="size-3" />}
            </Button>
          </div>
          <FieldDescription>
            {translate("host:m_d2b7c0ce44c1")} {translate("common:codeRepo.workflow.apiHint")}
          </FieldDescription>
        </Field>
      </FieldGroup>
    </PanelShell>
  );
}
