"use client";

import { Save, ChevronDown } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ModelPicker } from "@/components/assistant-settings/model-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import {
  emptyModelForm,
  formToModelSave,
  modelToForm,
  selectDiscoveredModel,
  type ModelForm,
  type ModelFormField,
  type VisibilityScope,
} from "@/lib/ai-model-form";
import { useSaveAiModel, useAiProviderDiscovery } from "@/lib/ai-hooks";
import { t } from "@/lib/assistant/text";
import type { AiModelMetadata, AiModelOut } from "@/lib/contracts.gen";
import { USER_SEARCH_KEY, searchUsers, useUsers } from "@/lib/user-hooks";
import { UserPicker } from "@/components/user-picker";
import { fromUser } from "@/lib/person-match";

const fieldMessage = (field: ModelFormField): string =>
  ({
    model: t.modelNameRequired(),
    context_window: t.contextWindowInvalid(),
    max_output_tokens: t.maxOutputInvalid(),
    temperature: t.temperatureInvalid(),
    user_ids: t.usersRequired(),
    price: t.priceInvalid(),
    thinking: t.thinkingInvalid(),
  })[field];


const thinkingPresets = () => ({
  effort: {
    levels: [
      { id: "low", label: t.thinkingLow(), params: { reasoning_effort: "low" } },
      { id: "medium", label: t.thinkingMedium(), params: { reasoning_effort: "medium" } },
      { id: "high", label: t.thinkingHigh(), params: { reasoning_effort: "high" } },
    ],
    default: "medium",
  },
  toggle: {
    levels: [
      { id: "off", label: t.thinkingOff(), params: { enable_thinking: false } },
      { id: "on", label: t.thinkingOn(), params: { enable_thinking: true } },
    ],
    default: "off",
  },
});


function VisibleUsers({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {

  const users = useUsers("");
  return (
    <div className="space-y-2" data-slot="user-picker">
      <UserPicker
        multiple
        value={value}
        onChange={onChange}
        search={searchUsers}
        searchKey={USER_SEARCH_KEY}
        known={(users.data ?? []).map(fromUser)}
        placeholder={t.searchUsers()}
        aria-label={t.searchUsers()}
      />
      <p className="text-muted-foreground text-xs">{t.pickedUsers(value.length)}</p>
    </div>
  );
}


export function ModelDialog({
  providerId,
  model,
  onClose,
}: {
  providerId: number;
  model: AiModelOut | null;
  onClose: () => void;
}) {
  useLocale();
  const save = useSaveAiModel();
  const discovery = useAiProviderDiscovery(providerId);
  const [form, setForm] = useState<ModelForm>(() =>
    model ? modelToForm(model) : emptyModelForm(),
  );
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ModelForm>) => setForm((current) => ({ ...current, ...patch }));
  const discovered = discovery.data?.models.find((item) => item.model === form.model.trim());
  const saved =
    model?.model === form.model.trim() && model.limits_mode === "auto" && model.limits_source
      ? model
      : null;
  const spec: AiModelMetadata | undefined = saved
    ? {
        ...discovered,
        model: saved.model,
        source: saved.limits_source,
        context_window: saved.context_window,
        max_output_tokens: saved.max_output_tokens,
      }
    : discovered;
  const manual = form.limits_mode === "manual";
  const confirmed =
    spec?.context_window != null &&
    spec?.max_output_tokens != null &&
    spec.max_output_tokens > 0 &&
    spec.max_output_tokens <= spec.context_window;

  const submit = () => {
    const result = formToModelSave(form);
    if (!result.ok) {
      setError(fieldMessage(result.field));
      return;
    }
    setError(null);
    save.mutate(
      { providerId, modelId: model?.id ?? null, payload: result.value },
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
          <DialogTitle>{model ? t.editModel() : t.addModel()}</DialogTitle>
          <DialogDescription>{translate("host:aiCatalog.dialogHint")}</DialogDescription>
        </DialogHeader>
        {error ? (
          <Alert variant="destructive" role="alert" data-slot="model-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="model-name">{t.modelUpstreamLabel()}</FieldLabel>
            <ModelPicker
              models={discovery.data?.models ?? []}
              value={form.model}
              loading={discovery.isFetching}
              onSelect={(item) => setForm((current) => selectDiscoveredModel(current, item))}
            />
            <FieldDescription>{translate("host:aiCatalog.modelHint")}</FieldDescription>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={discovery.isFetching}
              onClick={() => void discovery.refetch()}
            >
              <RefreshCw /> {translate("host:aiCatalog.refreshModels")}
            </Button>
            {discovery.error ? (
              <FieldDescription role="alert">{discovery.error.message}</FieldDescription>
            ) : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="model-label">{t.modelDisplayLabel()}</FieldLabel>
            <Input
              id="model-label"
              maxLength={200}
              value={form.label}
              onChange={(e) => set({ label: e.target.value })}
            />
            <FieldDescription>{t.modelDisplayHint()}</FieldDescription>
          </Field>
          {!manual && confirmed ? (
            <div className="flex flex-col gap-2 rounded-md border p-3">
              <Badge variant="secondary">{translate("host:aiCatalog.automatic")}</Badge>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-muted-foreground">{t.colWindow()}</dt>
                  <dd className="font-medium tabular-nums">
                    {spec.context_window?.toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t.maxOutputLabel()}</dt>
                  <dd className="font-medium tabular-nums">
                    {spec.max_output_tokens?.toLocaleString()}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-1">
                {spec.reasoning ? (
                  <Badge variant="outline">{translate("host:aiCatalog.reasoning")}</Badge>
                ) : null}
                {spec.tool_call ? (
                  <Badge variant="outline">{translate("host:aiCatalog.tools")}</Badge>
                ) : null}
                {spec.input_modalities?.includes("image") ? (
                  <Badge variant="outline">{translate("host:aiCatalog.imageInput")}</Badge>
                ) : null}
              </div>
              <FieldDescription>
                {translate("host:aiCatalog.source", {
                  source: spec.source,
                  date:
                    (saved
                      ? saved.updated_at?.slice(0, 10)
                      : discovery.data?.catalog_updated_at.slice(0, 10)) ||
                    model?.updated_at?.slice(0, 10) ||
                    "",
                })}
              </FieldDescription>
              {saved ? (
                <FieldDescription>{translate("host:aiCatalog.savedLimitsHint")}</FieldDescription>
              ) : null}
              <FieldDescription>{translate("host:aiCatalog.capabilitiesHint")}</FieldDescription>
            </div>
          ) : form.model && !manual && !discovery.isFetching ? (
            <FieldDescription>{translate("host:aiCatalog.unknownHint")}</FieldDescription>
          ) : null}
          <FieldDescription>
            {form.temperature
              ? translate("host:aiCatalog.temperatureOverride")
              : translate("host:aiCatalog.defaultsHint")}
          </FieldDescription>
          {discovery.data?.warnings?.map((warning) => (
            <FieldDescription key={warning}>{warning}</FieldDescription>
          ))}
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" className="w-full justify-between">
                {translate("host:aiCatalog.advanced")}
                {manual ? (
                  <Badge variant="secondary">{translate("host:aiCatalog.overrideActive")}</Badge>
                ) : null}
                <ChevronDown />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-3">
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="model-custom-name">
                    {translate("host:aiCatalog.customModel")}
                  </FieldLabel>
                  <Input
                    id="model-custom-name"
                    maxLength={200}
                    value={form.model}
                    onChange={(e) => set({ model: e.target.value })}
                  />
                </Field>
                <Field orientation="horizontal">
                  <Checkbox
                    id="model-manual-limits"
                    checked={manual}
                    onCheckedChange={(checked) =>
                      set({
                        limits_mode: checked === true ? "manual" : "auto",
                        ...(checked === true && confirmed
                          ? {
                              context_window: String(spec.context_window),
                              max_output_tokens: String(spec.max_output_tokens),
                            }
                          : {}),
                      })
                    }
                  />
                  <FieldLabel htmlFor="model-manual-limits">
                    {translate("host:aiCatalog.manualOverride")}
                  </FieldLabel>
                </Field>
                {manual ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Field>
                      <FieldLabel htmlFor="model-window">{t.contextWindowLabel()}</FieldLabel>
                      <Input
                        id="model-window"
                        inputMode="numeric"
                        value={form.context_window}
                        placeholder={translate("host:aiCatalog.unconfirmed")}
                        onChange={(e) => set({ context_window: e.target.value })}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="model-max-output">{t.maxOutputLabel()}</FieldLabel>
                      <Input
                        id="model-max-output"
                        inputMode="numeric"
                        value={form.max_output_tokens}
                        placeholder={translate("host:aiCatalog.unconfirmed")}
                        onChange={(e) => set({ max_output_tokens: e.target.value })}
                      />
                    </Field>
                  </div>
                ) : null}
                <Field>
                  <FieldLabel htmlFor="model-temperature">{t.temperatureLabel()}</FieldLabel>
                  <Input
                    id="model-temperature"
                    inputMode="decimal"
                    placeholder={translate("host:aiCatalog.providerDefault")}
                    value={form.temperature}
                    onChange={(e) => set({ temperature: e.target.value })}
                  />
                  <FieldDescription>{t.temperatureHint()}</FieldDescription>
                  {spec?.temperature === false ? (
                    <FieldDescription>{translate("host:aiCatalog.noTemperature")}</FieldDescription>
                  ) : null}
                </Field>
                <Field data-slot="model-price">
                  <FieldLabel>{t.priceLabel()}</FieldLabel>
                  <div className="grid grid-cols-3 gap-2">
                    <Input
                      aria-label={t.priceInput()}
                      inputMode="decimal"
                      placeholder={t.priceInput()}
                      value={form.price_input}
                      onChange={(e) => set({ price_input: e.target.value })}
                    />
                    <Input
                      aria-label={t.priceOutput()}
                      inputMode="decimal"
                      placeholder={t.priceOutput()}
                      value={form.price_output}
                      onChange={(e) => set({ price_output: e.target.value })}
                    />
                    <Input
                      aria-label={t.priceCurrency()}
                      maxLength={8}
                      value={form.currency}
                      onChange={(e) => set({ currency: e.target.value })}
                    />
                  </div>
                  <FieldDescription>{t.priceHint()}</FieldDescription>
                </Field>
                <Field data-slot="model-thinking">
                  <FieldLabel htmlFor="model-thinking">{t.thinkingTitle()}</FieldLabel>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ["effort", t.thinkingPresetEffort()],
                        ["toggle", t.thinkingPresetToggle()],
                      ] as const
                    ).map(([key, label]) => (
                      <Button
                        key={key}
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          set({ thinking: JSON.stringify(thinkingPresets()[key], null, 2) })
                        }
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <Textarea
                    id="model-thinking"
                    rows={5}
                    className="font-mono text-xs"
                    placeholder={t.thinkingPlaceholder()}
                    value={form.thinking}
                    onChange={(e) => set({ thinking: e.target.value })}
                  />
                  <FieldDescription>{t.thinkingHint()}</FieldDescription>
                </Field>
                <Field data-slot="model-compat">
                  <FieldLabel>{t.compatTitle()}</FieldLabel>
                  <FieldDescription>{t.compatHint()}</FieldDescription>
                  {(
                    [
                      ["strict", t.compatStrict()],
                      ["parallel_tool_calls", t.compatParallel()],
                      ["tool_choice_required", t.compatToolChoice()],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} className="flex items-center gap-2">
                      <Switch
                        id={`compat-${key}`}
                        checked={form.compat[key]}
                        onCheckedChange={(on) => set({ compat: { ...form.compat, [key]: on } })}
                      />
                      <label htmlFor={`compat-${key}`} className="text-sm">
                        {label}
                      </label>
                    </div>
                  ))}
                  <p className="text-sm">{t.compatMaxTokensField()}</p>
                  <RadioGroup
                    value={form.compat.max_tokens_field ?? "auto"}
                    onValueChange={(value) =>
                      set({
                        compat: {
                          ...form.compat,
                          max_tokens_field:
                            value === "auto"
                              ? null
                              : (value as "max_tokens" | "max_completion_tokens"),
                        },
                      })
                    }
                  >
                    {(
                      [
                        ["auto", t.compatMaxTokensAuto()],
                        ["max_tokens", "max_tokens"],
                        ["max_completion_tokens", "max_completion_tokens"],
                      ] as const
                    ).map(([value, label]) => (
                      <div key={value} className="flex items-center gap-2">
                        <RadioGroupItem id={`compat-field-${value}`} value={value} />
                        <label htmlFor={`compat-field-${value}`} className="text-sm">
                          {label}
                        </label>
                      </div>
                    ))}
                  </RadioGroup>
                </Field>
              </FieldGroup>
            </CollapsibleContent>
          </Collapsible>
          <Field>
            <FieldLabel>{t.visibilityLabel()}</FieldLabel>
            <RadioGroup
              value={form.scope}
              onValueChange={(scope) => set({ scope: scope as VisibilityScope })}
            >
              {(
                [
                  ["all", t.scopeAll()],
                  ["admins", t.scopeAdmins()],
                  ["users", t.scopeUsers()],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value={value} /> {label}
                </label>
              ))}
            </RadioGroup>
            {form.scope === "users" ? (
              <VisibleUsers value={form.user_ids} onChange={(user_ids) => set({ user_ids })} />
            ) : null}
          </Field>
          <Field orientation="horizontal">
            <Switch
              id="model-enabled"
              checked={form.enabled}
              onCheckedChange={(enabled) => set({ enabled })}
            />
            <FieldLabel htmlFor="model-enabled">{t.enabledLabel()}</FieldLabel>
          </Field>
          <Field orientation="horizontal">
            <Switch
              id="model-can-see-image"
              checked={form.can_see_image}
              onCheckedChange={(can_see_image) => set({ can_see_image })}
            />
            <FieldLabel htmlFor="model-can-see-image">{t.canSeeImageLabel()}</FieldLabel>
          </Field>
        </FieldGroup>
        <div>
          <Button
            type="button"
            disabled={save.isPending || (!manual && !confirmed)}
            onClick={submit}
          >
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
