"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { localizedText } from "@/i18n/localized";

import { Lock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { SemanticModelDraft, SemanticModelIssue } from "@/lib/contracts.gen";
import { COMMON_TIMEZONES } from "@/lib/format";
import { cubes, objects, type Selection } from "@/lib/semantic-model";
import { DataPermissionInfo, ModelRowPolicy } from "./model-row-policy";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.modelEditor.${key}`, params);


export function ModelSettings({
  draft,
  code,
  spaceId,
  published,
  publishedTimezone,
  systemTimezone,
  issues,
  disabled,
  onChange,
  onSelect,
}: {
  draft: SemanticModelDraft;

  code: string;

  spaceId: string | undefined;

  published: boolean;

  publishedTimezone: string | null;
  systemTimezone: string | undefined;
  issues: SemanticModelIssue[];
  disabled: boolean;
  onChange: (d: SemanticModelDraft) => void;
  onSelect: (s: Selection) => void;
}) {
  const { locale: uiLocale } = useLocale();


  const timezone = draft.timezone ?? "UTC";
  const options = [...new Set([timezone, ...COMMON_TIMEZONES])];
  const views = objects(draft.native?.views);
  return (
    <div className="flex flex-col gap-4">

      <section
        aria-label={translate("host:m_2c38d54345da")}
        className="flex flex-col gap-1.5 rounded-md border p-3 text-xs"
      >
        <p className="text-muted-foreground">
          {cubes(draft).length} {translate("host:m_75e41c8f080f")} {views.length}{" "}
          {translate("host:m_dbeb879b9a49")}{" "}
        </p>
        {views.length ? (
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {views.map((view) => (
              <li key={String(view.name)}>
                <Button
                  variant="link"
                  size="xs"
                  className="h-auto p-0"
                  onClick={() => onSelect({ kind: "view", name: String(view.name) })}
                >
                  {localizedText(
                    draft.view_localizations?.[String(view.name)],
                    "title",
                    uiLocale,
                    typeof view.title === "string" && view.title ? view.title : String(view.name),
                  )}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="model-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
          <Input
            id="model-name"
            value={draft.name}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="model-id">{translate("host:m_8b84338de394")}</FieldLabel>
          <Input id="model-id" value={draft.id} disabled readOnly />
          <FieldDescription>{t("idHint")}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="model-description">{translate("host:m_4262c45dc797")}</FieldLabel>
          <Textarea
            id="model-description"
            value={draft.description ?? ""}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, description: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="model-timezone">{translate("host:m_cfbfd37f4347")}</FieldLabel>
          <Select
            value={timezone}
            disabled={disabled}
            onValueChange={(value) => onChange({ ...draft, timezone: value })}
          >
            <SelectTrigger id="model-timezone" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((tz) => (
                <SelectItem key={tz} value={tz}>
                  {tz}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {systemTimezone && timezone !== systemTimezone && (
            <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">


              {timezone === "UTC"
                ? translate("host:m_cfcee9c370cb", { v0: systemTimezone })
                : `${translate("host:m_f9badce6074b")} ${systemTimezone}`}
              <Button
                variant="link"
                size="xs"
                className="h-auto p-0"
                disabled={disabled}
                onClick={() => onChange({ ...draft, timezone: systemTimezone })}
              >
                {" "}
                {translate("host:m_b30909b484c9")}{" "}
              </Button>
            </p>
          )}
          <FieldDescription> {translate("host:m_37d08c5d45d2")} </FieldDescription>
          {publishedTimezone && publishedTimezone !== timezone && (
            <p role="status" className="text-warning text-xs">
              {t("timezoneChanged", { from: publishedTimezone })}
            </p>
          )}
        </Field>
        <Field>
          <FieldLabel className="flex items-center gap-1">
            <Lock className="size-3.5" />
            {translate("host:m_4cffce2eeabc")}
            <DataPermissionInfo />
          </FieldLabel>
          {spaceId && (
            <ModelRowPolicy spaceId={spaceId} code={code} draft={draft} published={published} />
          )}
          <FieldDescription>{translate("host:m_b4f0b34fde55")}</FieldDescription>
        </Field>
      </FieldGroup>
    </div>
  );
}
