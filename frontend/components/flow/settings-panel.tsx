"use client";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";

import { PanelShell } from "@/components/flow/panel-shell";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import type { WorkflowDefinition, WorkflowSummary } from "@/lib/contracts.gen";
import { useSetWorkflowEnabled } from "@/lib/hooks";


export type WorkflowSettings = Omit<WorkflowDefinition, "spec">;

const codeText = (key: string) => translate(`common:codeRepo.workflow.${key}`);










export function SettingsPanel({
  workflowId,
  settings,
  onChange,
  workflow,
  canSchedule = true,
}: {
  workflowId: string;
  settings: WorkflowSettings;
  onChange: (part: Partial<WorkflowSettings>) => void;

  workflow: WorkflowSummary | undefined;
  canSchedule?: boolean;
}) {
  useLocale();

  const setEnabled = useSetWorkflowEnabled();
  const [name, setName] = useState(settings.name);
  const [description, setDescription] = useState(settings.description ?? "");
  const [lane, setLane] = useState(settings.lane ?? "");
  const [timeoutText, setTimeoutText] = useState(String(settings.timeout_seconds ?? 0));

  useEffect(() => {
    setName(settings.name);
    setDescription(settings.description ?? "");
    setLane(settings.lane ?? "");
    setTimeoutText(String(settings.timeout_seconds ?? 0));
  }, [settings.name, settings.description, settings.lane, settings.timeout_seconds]);

  return (
    <PanelShell title={translate("host:m_df3d58c7d84b")}>
      <FieldGroup className="p-3">
        <Field>
          <FieldLabel htmlFor="s-code">{translate("host:m_e66883ffd17e")}</FieldLabel>
          <Input id="s-code" className="figure h-8" value={workflowId} readOnly disabled />
          <FieldDescription>{translate("host:m_b0ef20ba12a6")}</FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="s-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
          <Input
            id="s-name"
            className="h-8"
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name.trim() && name !== settings.name && onChange({ name: name.trim() })}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="s-desc">{translate("host:m_4262c45dc797")}</FieldLabel>
          <Textarea
            id="s-desc"
            rows={3}
            className="text-xs"
            placeholder={translate("host:m_3d7bd9b6fc2c")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== (settings.description ?? "") && onChange({ description })}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="s-lane">{codeText("lane")}</FieldLabel>
          <Input
            id="s-lane"
            className="figure h-8"
            maxLength={64}
            value={lane}
            onChange={(e) => setLane(e.target.value)}
            onBlur={() => lane !== (settings.lane ?? "") && onChange({ lane: lane.trim() })}
          />
          <FieldDescription>{codeText("laneHint")}</FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="s-timeout">{codeText("timeout")}</FieldLabel>
          <Input
            id="s-timeout"
            type="number"
            min={0}
            max={7 * 24 * 3600}
            className="figure h-8 w-32"
            value={timeoutText}
            onChange={(e) => setTimeoutText(e.target.value)}
            onBlur={() => {
              const seconds = Math.max(0, Math.floor(Number(timeoutText) || 0));
              if (seconds !== (settings.timeout_seconds ?? 0))
                onChange({ timeout_seconds: seconds });
              else setTimeoutText(String(seconds));
            }}
          />
          <FieldDescription>{codeText("timeoutHint")}</FieldDescription>
        </Field>

        <Field orientation="horizontal">
          <FieldLabel htmlFor="s-enabled">{translate("host:m_f4f0ead1116b")}</FieldLabel>
          <Switch
            id="s-enabled"
            checked={workflow?.enabled ?? true}
            disabled={!workflow || !canSchedule || setEnabled.isPending}
            onCheckedChange={(enabled) =>
              workflow &&
              setEnabled.mutate(
                { id: workflow.id, enabled },
                {
                  onError: (error) =>
                    toast.error(translate("host:m_6309a3bb5ba4"), {
                      description: error instanceof ApiError ? error.message : String(error),
                    }),
                },
              )
            }
          />
        </Field>
        <FieldDescription className="-mt-2">
          {" "}
          {translate("host:m_0356e00f92f1")} {codeText("enableNote")}{" "}
        </FieldDescription>

        <Field>
          <FieldLabel>{translate("host:m_70fef641e42e")}</FieldLabel>
          <dl className="text-muted-foreground space-y-1 text-[11px]">
            <div className="flex justify-between gap-2">
              <dt>{translate("host:m_45d004d1c194")}</dt>
              <dd className="figure">{translate("host:m_dffad4c6709c")}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{translate("host:m_ce86ce35a5a4")}</dt>
              <dd className="figure">4</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{translate("host:m_03bb742ccac8")}</dt>
              <dd>{translate("host:m_ad1dc178ee48")}</dd>
            </div>
          </dl>
          <FieldDescription> {translate("host:m_cac54ab32c44")} </FieldDescription>
        </Field>

        <Field>
          <FieldLabel>{translate("host:m_f9b334e80b9a")}</FieldLabel>
          <FieldDescription>
            {" "}
            {translate("host:m_94d140a038df")}
            <b className="font-medium">{translate("host:m_186be2232e2c")}</b>{" "}
            {translate("host:m_7b7c38868215")}{" "}
            <Link
              href="/admin/storage"
              className="text-primary mx-0.5 underline underline-offset-2"
            >
              {" "}
              {translate("host:m_fb587283ec59")}{" "}
            </Link>{" "}
            {translate("host:m_002c2b82fa4c")}{" "}
          </FieldDescription>
        </Field>
      </FieldGroup>
      <div className="h-4" />
    </PanelShell>
  );
}
