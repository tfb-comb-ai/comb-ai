"use client";

import { Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useSaveAiProvider, useAiProviderPresets } from "@/lib/ai-hooks";
import { t } from "@/lib/assistant/text";
import { type ApiFormat, presetUrl } from "@/lib/ai-provider-format";
import type { AiProviderOut } from "@/lib/contracts.gen";


export function ProviderDialog({
  provider,
  onClose,
}: {
  provider: AiProviderOut | null;
  onClose: () => void;
}) {
  useLocale();
  const save = useSaveAiProvider();
  const presets = useAiProviderPresets();
  const [presetId, setPresetId] = useState(
    provider?.preset_id ?? (provider?.kind === "openai" ? "custom" : "newapi"),
  );
  const [name, setName] = useState(provider?.name ?? "New API");
  const [kind, setKind] = useState<"openai" | "newapi">(provider?.kind ?? "newapi");
  const [baseUrl, setBaseUrl] = useState(provider?.base_url ?? "");
  const [apiFormat, setApiFormat] = useState<ApiFormat>(provider?.api_format ?? "openai_chat");
  const [apiKey, setApiKey] = useState("");
  const [enabled, setEnabled] = useState(provider?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const autoModelsNeedConfirmation =
    provider?.models.some((model) => model.limits_mode === "auto") &&
    (baseUrl.trim().replace(/\/$/, "") !== provider.base_url.replace(/\/$/, "") ||
      kind !== provider.kind);
  const keyOriginChanged = (() => {
    if (!provider?.has_key) return false;
    try {
      return new URL(baseUrl).origin !== new URL(provider.base_url).origin;
    } catch {
      return true;
    }
  })();
  const preset = presets.data?.find((item) => item.id === presetId);
  const choosePreset = (id: string) => {
    const next = presets.data?.find((item) => item.id === id);
    if (!next) return;
    setPresetId(id);
    setKind(next.kind ?? "openai");
    setApiFormat(next.api_format ?? "openai_chat");
    setName(next.name);
    if (next.base_url) setBaseUrl(next.base_url);
    else if (id !== presetId) setBaseUrl("");

    setApiKey("");
  };

  const chooseFormat = (format: ApiFormat) => {
    setApiFormat(format);
    const url = presetUrl(preset, format);
    if (url) setBaseUrl(url);
  };
  const expectedUrl = presetUrl(preset, apiFormat);

  const submit = () => {
    setError(null);
    save.mutate(
      {
        id: provider?.id ?? null,
        payload: {
          name: name.trim(),
          base_url: baseUrl.trim(),
          api_key: apiKey || null,
          enabled,
          kind,
          preset_id: presetId === "custom" ? null : presetId,
          api_format: apiFormat,
          sort_order: provider?.sort_order ?? 0,
        },
      },
      {
        onSuccess: () => {
          toast.success(translate("host:m_1bd91a7d0c53"));
          onClose();
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{provider ? t.editProvider() : t.addProvider()}</DialogTitle>
          <DialogDescription>{translate("host:m_d1354a8c2c1c")}</DialogDescription>
        </DialogHeader>
        {error ? (
          <Alert variant="destructive" role="alert" data-slot="provider-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="provider-kind">
              {translate("host:aiCatalog.providerPreset")}
            </FieldLabel>
            <Select value={presetId} onValueChange={choosePreset}>
              <SelectTrigger id="provider-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {(
                    presets.data ?? [
                      { id: "newapi", name: "New API" },
                      { id: "custom", name: "OpenAI Compatible" },
                    ]
                  ).map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>
              {preset?.description || translate("host:aiCatalog.presetHint")}
            </FieldDescription>
            {preset?.docs_url ? (
              <a
                className="text-primary text-sm underline underline-offset-4"
                href={preset.docs_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {translate("host:aiCatalog.providerDocs")}
              </a>
            ) : null}
            {presets.error ? (
              <FieldDescription role="alert">{presets.error.message}</FieldDescription>
            ) : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="provider-name">{t.providerName()}</FieldLabel>
            <Input
              id="provider-name"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <FieldDescription>{t.providerNameHint()}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="provider-format">
              {translate("host:aiCatalog.apiFormat")}
            </FieldLabel>
            <Select value={apiFormat} onValueChange={(v) => chooseFormat(v as ApiFormat)}>
              <SelectTrigger id="provider-format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="openai_chat">
                    {translate("host:aiCatalog.apiFormatOpenAI")}
                  </SelectItem>
                  <SelectItem value="anthropic">
                    {translate("host:aiCatalog.apiFormatAnthropic")}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>
              {apiFormat === "anthropic" && preset?.base_url && !expectedUrl
                ? translate("host:aiCatalog.apiFormatNoAddress")
                : translate("host:aiCatalog.apiFormatHint")}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="provider-url">{translate("host:m_03b11112dc97")}</FieldLabel>
            <Input
              id="provider-url"
              placeholder={
                apiFormat === "anthropic"
                  ? "https://api.example.com/anthropic"
                  : "https://api.example.com/v1"
              }
              value={baseUrl}
              onChange={(e) => {
                setBaseUrl(e.target.value);
                if (expectedUrl && e.target.value.replace(/\/$/, "") !== expectedUrl)
                  setPresetId("custom");
              }}
            />
          </Field>
          {autoModelsNeedConfirmation ? (
            <Alert>
              <AlertDescription>{translate("host:aiCatalog.reconfirmModels")}</AlertDescription>
            </Alert>
          ) : null}
          <Field>
            <FieldLabel htmlFor="provider-key">{translate("host:m_f67bca8f42bc")}</FieldLabel>
            <Input
              id="provider-key"
              type="password"
              autoComplete="off"
              placeholder={
                provider?.has_key && !keyOriginChanged
                  ? translate("host:m_b0c1165ab58a")
                  : translate("host:m_80a57e03f071")
              }
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <FieldDescription>
              {translate(
                keyOriginChanged ? "host:aiCatalog.newKeyRequired" : "host:m_bab687cb04b7",
              )}
            </FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Switch id="provider-enabled" checked={enabled} onCheckedChange={setEnabled} />
            <FieldLabel htmlFor="provider-enabled">{t.enabledLabel()}</FieldLabel>
          </Field>
        </FieldGroup>
        <div>
          <Button
            type="button"
            disabled={
              save.isPending ||
              !name.trim() ||
              !baseUrl.trim() ||
              (keyOriginChanged && !apiKey.trim())
            }
            onClick={submit}
          >
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
