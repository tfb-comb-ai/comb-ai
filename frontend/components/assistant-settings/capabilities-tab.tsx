"use client";

import { Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import {
  useCapabilities,
  usePutCapability,
  usePutTenantSettings,
  useTenantSettings,
} from "@/lib/assistant/config-hooks";
import { t as editText } from "@/lib/assistant/edit-text";
import { t } from "@/lib/assistant/text";
import { translate } from "@/i18n/runtime";


export function CapabilitiesTab() {
  const { locale: uiLocale } = useLocale();
  const capabilities = useCapabilities();
  const put = usePutCapability();
  const settings = useTenantSettings();
  const saveSettings = usePutTenantSettings();
  const [rounds, setRounds] = useState("");
  const [retention, setRetention] = useState("");
  const [hold, setHold] = useState(false);
  const [autoApply, setAutoApply] = useState(true);
  const [memoryOn, setMemoryOn] = useState(true);
  const [sources, setSources] = useState("");
  useEffect(() => {
    if (!settings.data) return;
    setRounds(String(settings.data.max_tool_rounds));
    setRetention(settings.data.retention_days?.toString() ?? "");
    setHold(settings.data.compliance_hold);
    setAutoApply(settings.data.auto_apply ?? true);
    setMemoryOn(settings.data.memory_enabled ?? true);
    setSources((settings.data.page_sources ?? []).join("\n"));
  }, [settings.data]);
  if (capabilities.isPending || settings.isPending) return <Skeleton className="h-60 w-full" />;

  const roundsNumber = Number(rounds);
  const retentionNumber = retention.trim() === "" ? null : Number(retention);
  const valid =
    Number.isInteger(roundsNumber) &&
    roundsNumber >= 1 &&
    roundsNumber <= 100 &&
    (retentionNumber === null || (Number.isInteger(retentionNumber) && retentionNumber >= 1));

  return (
    <div className="max-w-xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t.builtinTools()}</CardTitle>
          <p className="text-muted-foreground text-sm">{t.builtinToolsHint()}</p>
        </CardHeader>
        <CardContent>
          <ul className="divide-y" data-slot="tool-switches">
            {capabilities.data?.map((capability) => (
              <li key={capability.key} className="flex items-center justify-between py-2">
                <span className="text-sm">{t.toolTitle(capability.key)}</span>
                <Switch
                  aria-label={t.toolTitle(capability.key)}
                  data-tool={capability.key}
                  checked={capability.enabled}
                  disabled={put.isPending}
                  onCheckedChange={(enabled) =>
                    put.mutate(
                      { toolKey: capability.key, enabled },
                      { onError: (e) => toast.error(e.message) },
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.conversationSettings()}</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="max_tool_rounds">{t.toolRoundsLabel()}</FieldLabel>
              <Input
                id="max_tool_rounds"
                type="number"
                min={1}
                max={100}
                value={rounds}
                onChange={(event) => setRounds(event.target.value)}
              />
              <FieldDescription>{t.toolRoundsHint()}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="retention_days">{t.retentionLabel()}</FieldLabel>
              <Input
                id="retention_days"
                type="number"
                min={1}
                placeholder={t.unlimited()}
                value={retention}
                onChange={(event) => setRetention(event.target.value)}
              />
              <FieldDescription>{t.retentionHint()}</FieldDescription>
            </Field>
            <Field orientation="horizontal">
              <Switch
                id="compliance_hold"
                checked={hold}
                onCheckedChange={setHold}
                aria-label={t.complianceHoldLabel()}
              />
              <div className="space-y-1">
                <FieldLabel htmlFor="compliance_hold">{t.complianceHoldLabel()}</FieldLabel>
                <FieldDescription>{t.complianceHoldHint()}</FieldDescription>
              </div>
            </Field>
            <Field orientation="horizontal">
              <Switch
                id="auto_apply"
                checked={autoApply}
                onCheckedChange={setAutoApply}
                aria-label={editText.autoApplyAdminLabel()}
              />
              <div className="space-y-1">
                <FieldLabel htmlFor="auto_apply">{editText.autoApplyAdminLabel()}</FieldLabel>
                <FieldDescription>{editText.autoApplyAdminHint()}</FieldDescription>
              </div>
            </Field>
            <Field orientation="horizontal">
              <Switch
                id="memory_enabled"
                checked={memoryOn}
                onCheckedChange={setMemoryOn}
                aria-label={t.memoryEnabledAdminLabel()}
              />
              <div className="space-y-1">
                <FieldLabel htmlFor="memory_enabled">{t.memoryEnabledAdminLabel()}</FieldLabel>
                <FieldDescription>{t.memoryEnabledAdminHint()}</FieldDescription>
              </div>
            </Field>
            <Field>
              <FieldLabel htmlFor="page_sources">{t.pageSourcesLabel()}</FieldLabel>
              <Textarea
                id="page_sources"
                value={sources}
                rows={5}
                spellCheck={false}
                className="font-mono text-xs"
                placeholder="cdn.jsdelivr.net"
                onChange={(event) => setSources(event.target.value)}
              />
              <FieldDescription>{t.pageSourcesHint()}</FieldDescription>
            </Field>
            <Button
              type="button"
              disabled={!valid || saveSettings.isPending}
              onClick={() =>
                saveSettings.mutate(
                  {
                    max_tool_rounds: roundsNumber,
                    retention_days: retentionNumber,
                    compliance_hold: hold,
                    auto_apply: autoApply,
                    memory_enabled: memoryOn,

                    page_sources: sources
                      .split("\n")
                      .map((line) => line.trim())
                      .filter(Boolean),
                  },
                  {
                    onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
                    onError: (e) => toast.error(e.message),
                  },
                )
              }
            >
              <Save /> {t.saveSettings()}
            </Button>
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  );
}
