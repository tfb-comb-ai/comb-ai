"use client";

import { Save } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { ContentGuardCard } from "@/components/assistant-settings/content-guard-card";
import { McpOAuthCard } from "@/components/assistant-settings/mcp-oauth-card";
import { McpToolsCard } from "@/components/assistant-settings/mcp-tools-card";
import { ModelDialog } from "@/components/assistant-settings/model-dialog";
import { ProviderDialog } from "@/components/assistant-settings/provider-dialog";
import { ProviderUsage } from "@/components/assistant-settings/provider-usage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import {
  useAiProviders,
  useAiSettings,
  useDeleteAiModel,
  useDeleteAiProvider,
  useSaveAiModel,
  useSaveAiSettings,
  useTestAiModel,
  useSyncAiProvider,
  useAiProviderDiscovery,
} from "@/lib/ai-hooks";
import { formToModelSave, modelToForm, visibilityToScope } from "@/lib/ai-model-form";
import { t } from "@/lib/assistant/text";
import type { AiModelOut, AiProviderOut } from "@/lib/contracts.gen";
import { confirmDialog } from "@/lib/confirm";

const AUTO = "auto";

const visibilityText = (model: AiModelOut): string => {
  const visibility = model.visibility ?? { roles: [], user_ids: [] };
  const scope = visibilityToScope(visibility);
  if (scope === "admins") return t.scopeAdmins();
  if (scope === "users") return t.scopeUsersSummary(visibility.user_ids?.length ?? 0);
  return t.scopeAll();
};


function GlobalSettings({ providers }: { providers: AiProviderOut[] }) {
  const settings = useAiSettings();
  const save = useSaveAiSettings();
  const [defaultId, setDefaultId] = useState(AUTO);
  const [quota, setQuota] = useState("");
  useEffect(() => {
    if (!settings.data) return;
    setDefaultId(settings.data.default_model_id?.toString() ?? AUTO);
    setQuota(settings.data.daily_token_quota?.toString() ?? "");
  }, [settings.data]);
  if (settings.isPending) return <Skeleton className="h-40 w-full" />;
  const options = providers.flatMap((p) =>
    p.enabled
      ? p.models
          .filter((m) => m.enabled)
          .map((m) => ({ id: String(m.id), label: `${p.name} / ${m.label || m.model}` }))
      : [],
  );
  const quotaNumber = quota.trim() === "" ? null : Number(quota);
  const valid = quotaNumber === null || (Number.isInteger(quotaNumber) && quotaNumber >= 1);
  const submit = () =>
    save.mutate(
      {
        default_model_id: defaultId === AUTO ? null : Number(defaultId),
        daily_token_quota: quotaNumber,
      },
      {
        onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
        onError: (e) => toast.error(e.message),
      },
    );
  return (
    <Card data-slot="global-settings">
      <CardHeader>
        <CardTitle>{t.globalSettings()}</CardTitle>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="default-model">{t.defaultModelLabel()}</FieldLabel>
            <Select value={defaultId} onValueChange={setDefaultId}>
              <SelectTrigger id="default-model" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>{t.firstAvailable()}</SelectItem>
                {options.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>{t.defaultModelHint()}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="daily_token_quota">{t.dailyQuotaLabel()}</FieldLabel>
            <Input
              id="daily_token_quota"
              inputMode="numeric"
              placeholder={t.unlimited()}
              value={quota}
              onChange={(e) => setQuota(e.target.value)}
            />
            <FieldDescription>{t.dailyQuotaHint()}</FieldDescription>
          </Field>
          <div>
            <Button onClick={submit} disabled={save.isPending || !valid}>
              <Save /> {translate("host:m_a3030bf8f16d")}
            </Button>
          </div>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

type ModelEditing = { providerId: number; model: AiModelOut | null };


function ProviderCard({
  provider,
  defaultModelId,
  onEditProvider,
  onEditModel,
}: {
  provider: AiProviderOut;
  defaultModelId: number | null;
  onEditProvider: () => void;
  onEditModel: (editing: ModelEditing) => void;
}) {
  const remove = useDeleteAiProvider();
  const removeModel = useDeleteAiModel();
  const saveSettings = useSaveAiSettings();
  const saveModel = useSaveAiModel();
  const test = useTestAiModel();
  const sync = useSyncAiProvider();
  const discovery = useAiProviderDiscovery(provider.id, provider.enabled && provider.has_key);
  const [testingId, setTestingId] = useState<number | null>(null);

  const deleteProvider = async () => {
    const ok = await confirmDialog({
      title: t.deleteProviderTitle(provider.name),
      description: t.deleteProviderBody(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (ok) remove.mutate(provider.id, { onError: (e) => toast.error(e.message) });
  };
  const deleteModel = async (model: AiModelOut) => {
    const ok = await confirmDialog({
      title: t.deleteModelTitle(model.label || model.model),
      description: t.deleteModelBody(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (ok) removeModel.mutate(model.id, { onError: (e) => toast.error(e.message) });
  };
  const runTest = (model: AiModelOut) => {
    setTestingId(model.id);
    test.mutate(model.id, {
      onSuccess: (result) =>
        result.ok
          ? toast.success(t.testOk(result.latency_ms))
          : toast.error(t.testFailed(result.message)),
      onError: (e) => toast.error(t.testFailed(e.message)),
      onSettled: () => setTestingId(null),
    });
  };
  const makeDefault = (model: AiModelOut) => {
    const finish = {
      onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
      onError: (e: Error) => toast.error(e.message),
    };

    if (!model.enabled) {
      const payload = formToModelSave(modelToForm({ ...model, enabled: true }));
      if (!payload.ok) {
        toast.error(t.modelNameRequired());
        return;
      }
      saveModel.mutate(
        {
          providerId: provider.id,
          modelId: model.id,
          payload: payload.value,
        },
        {
          onError: finish.onError,
          onSuccess: () => saveSettings.mutate({ default_model_id: model.id }, finish),
        },
      );
      return;
    }
    saveSettings.mutate({ default_model_id: model.id }, finish);
  };

  return (
    <Card data-slot="provider-card" data-provider={provider.name}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>{provider.name}</CardTitle>
          {provider.kind === "newapi" ? <Badge variant="secondary">New API</Badge> : null}
          {provider.api_format === "anthropic" ? (
            <Badge variant="secondary">{translate("host:aiCatalog.apiFormatBadge")}</Badge>
          ) : null}
          {provider.enabled ? null : <Badge variant="secondary">{t.disabledBadge()}</Badge>}
          {provider.has_key ? null : <Badge variant="destructive">{t.keyMissingBadge()}</Badge>}
          <span className="text-muted-foreground text-xs">{provider.base_url}</span>
          <div className="flex-1" />
          <Button
            size="sm"
            variant="outline"
            onClick={() => onEditModel({ providerId: provider.id, model: null })}
          >
            <Plus /> {translate("host:aiCatalog.chooseModel")}
          </Button>
          <Button size="sm" variant="outline" onClick={onEditProvider}>
            {t.edit()}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void deleteProvider()}>
            {t.delete()}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-3 flex flex-col gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={sync.isPending || discovery.isFetching || !provider.has_key}
            onClick={() =>
              sync.mutate(provider.id, { onError: (error) => toast.error(error.message) })
            }
          >
            {translate("host:aiCatalog.sync")}
          </Button>
          {discovery.data ? (
            <p className="text-muted-foreground text-xs">
              {translate(
                discovery.data.models_source === "catalog"
                  ? "host:aiCatalog.catalogCandidates"
                  : "host:aiCatalog.synced",
                { count: discovery.data.models.length },
              )}
            </p>
          ) : null}
          {discovery.data ? <ProviderUsage data={discovery.data} /> : null}
          {discovery.error ? (
            <p className="text-destructive text-xs" role="alert">
              {discovery.error.message}
            </p>
          ) : null}
          {discovery.data?.warnings?.map((warning) => (
            <p key={warning} className="text-muted-foreground text-xs">
              {warning}
            </p>
          ))}
        </div>
        {provider.models.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t.noModelsYet()}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.modelDisplayLabel()}</TableHead>
                <TableHead>{t.colWindow()}</TableHead>
                <TableHead>{t.maxOutputLabel()}</TableHead>
                <TableHead>{t.temperatureLabel()}</TableHead>
                <TableHead>{t.colVisibility()}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {provider.models.map((model) => (
                <TableRow key={model.id} data-slot="model-row" data-model={model.model}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{model.label || model.model}</span>
                      {model.id === defaultModelId ? <Badge>{t.defaultBadge()}</Badge> : null}
                      {model.enabled ? null : (
                        <Badge variant="secondary">{t.disabledBadge()}</Badge>
                      )}
                    </div>
                    <div className="text-muted-foreground text-xs">{model.model}</div>
                  </TableCell>
                  <TableCell>{model.context_window}</TableCell>
                  <TableCell>{model.max_output_tokens}</TableCell>
                  <TableCell>
                    {model.temperature ?? translate("host:aiCatalog.providerDefault")}
                  </TableCell>
                  <TableCell>{visibilityText(model)}</TableCell>
                  <TableCell className="space-x-1 text-right whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={testingId === model.id}
                      onClick={() => runTest(model)}
                    >
                      {testingId === model.id ? t.testingModel() : t.testModel()}
                    </Button>
                    {model.id === defaultModelId ? null : (
                      <Button size="sm" variant="ghost" onClick={() => makeDefault(model)}>
                        {t.setDefault()}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onEditModel({ providerId: provider.id, model })}
                    >
                      {t.edit()}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void deleteModel(model)}>
                      {t.delete()}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}


export function ProviderTab() {
  useLocale();
  const providers = useAiProviders();
  const settings = useAiSettings();
  const [editingProvider, setEditingProvider] = useState<AiProviderOut | "new" | null>(null);
  const [editingModel, setEditingModel] = useState<ModelEditing | null>(null);
  if (providers.isPending) return <Skeleton className="h-48 w-full" />;
  const list = providers.data ?? [];
  return (
    <div className="max-w-4xl space-y-4">
      <p className="text-muted-foreground text-sm">{t.providersHint()}</p>
      <GlobalSettings providers={list} />
      <ContentGuardCard />
      <McpToolsCard />
      <McpOAuthCard />
      <div className="flex items-center">
        <div className="flex-1" />
        <Button onClick={() => setEditingProvider("new")}>
          <Plus /> {t.addProvider()}
        </Button>
      </div>
      {list.length === 0 ? (
        <p className="text-muted-foreground text-sm" data-slot="no-providers">
          {t.noProviders()}
        </p>
      ) : (
        list.map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            defaultModelId={settings.data?.default_model_id ?? null}
            onEditProvider={() => setEditingProvider(provider)}
            onEditModel={setEditingModel}
          />
        ))
      )}
      {editingProvider ? (
        <ProviderDialog
          provider={editingProvider === "new" ? null : editingProvider}
          onClose={() => setEditingProvider(null)}
        />
      ) : null}
      {editingModel ? (
        <ModelDialog
          providerId={editingModel.providerId}
          model={editingModel.model}
          onClose={() => setEditingModel(null)}
        />
      ) : null}
    </div>
  );
}
