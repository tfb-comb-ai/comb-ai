"use client";

import { Save } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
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
import { useAiProviders, useAiTenants, useDeleteAiTenant, useSaveAiTenant } from "@/lib/ai-hooks";
import { t } from "@/lib/assistant/text";
import type { AiTenantPolicyOut } from "@/lib/contracts.gen";
import { confirmDialog } from "@/lib/confirm";

type ModelOption = { id: number; label: string };


type QuotaMode = "unset" | "number" | "unlimited";

function TenantDialog({
  tenant,
  models,
  onClose,
}: {
  tenant: AiTenantPolicyOut | null;
  models: ModelOption[];
  onClose: () => void;
}) {
  useLocale();
  const save = useSaveAiTenant();
  const [tenantId, setTenantId] = useState(tenant?.tenant_id ?? "");
  const [enabled, setEnabled] = useState(tenant?.enabled ?? true);
  const [picked, setPicked] = useState<number[]>(tenant?.model_ids ?? []);
  const [mode, setMode] = useState<QuotaMode>(
    tenant === null ? "unset" : tenant.daily_token_quota === null ? "unlimited" : "number",
  );
  const [quota, setQuota] = useState(tenant?.daily_token_quota?.toString() ?? "");
  const [error, setError] = useState<string | null>(null);

  const quotaNumber = Number(quota);
  const quotaOk =
    mode === "unlimited" ||
    (mode === "number" && Number.isInteger(quotaNumber) && quotaNumber >= 1);
  const ready = tenantId.trim() !== "" && quotaOk && (!enabled || picked.length > 0);
  const toggle = (id: number, on: boolean) =>
    setPicked((now) => (on ? [...now, id] : now.filter((x) => x !== id)));

  const submit = () =>
    save.mutate(
      {
        tenantId: tenantId.trim(),
        payload: {
          enabled,
          model_ids: picked,
          daily_token_quota: mode === "unlimited" ? null : quotaNumber,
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

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tenant ? t.tenantEditTitle() : t.tenantAdd()}</DialogTitle>
          <DialogDescription>{t.tenantsHint()}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="tenant-id">{t.tenantColId()}</FieldLabel>
            <Input
              id="tenant-id"
              value={tenantId}
              readOnly={tenant !== null}
              onChange={(e) => setTenantId(e.target.value)}
            />
            <FieldDescription>{t.tenantIdHint()}</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Switch id="tenant-enabled" checked={enabled} onCheckedChange={setEnabled} />
            <FieldLabel htmlFor="tenant-enabled">{t.tenantEnabledLabel()}</FieldLabel>
          </Field>
          <Field>
            <FieldLabel>{t.tenantModelsLabel()}</FieldLabel>
            {models.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t.tenantNoModels()}</p>
            ) : (
              <ul className="grid gap-1" data-slot="tenant-models">
                {models.map((m) => (
                  <li key={m.id}>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={picked.includes(m.id)}
                        onCheckedChange={(on) => toggle(m.id, on === true)}
                      />
                      {m.label}
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <FieldDescription>{t.tenantModelsHint()}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="tenant-quota">{t.tenantQuotaLabel()}</FieldLabel>
            <div className="flex items-center gap-3">
              <Input
                id="tenant-quota"
                inputMode="numeric"
                className="max-w-48"
                placeholder={t.tenantQuotaPlaceholder()}
                disabled={mode === "unlimited"}
                value={quota}
                onChange={(e) => {
                  setQuota(e.target.value);
                  setMode(e.target.value.trim() === "" ? "unset" : "number");
                }}
              />
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  id="tenant-unlimited"
                  checked={mode === "unlimited"}
                  onCheckedChange={(on) => {
                    if (on === true) {
                      setMode("unlimited");
                      setQuota("");
                    } else setMode("unset");
                  }}
                />
                {t.unlimited()}
              </label>
            </div>
            <FieldDescription>{t.tenantQuotaHint()}</FieldDescription>
          </Field>
        </FieldGroup>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <Button type="button" disabled={save.isPending || !ready} onClick={submit}>
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
          {!quotaOk ? (
            <span className="text-muted-foreground text-sm">{t.tenantCapRequired()}</span>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}


export function TenantsTab() {
  useLocale();
  const tenants = useAiTenants();
  const providers = useAiProviders();
  const remove = useDeleteAiTenant();
  const [editing, setEditing] = useState<AiTenantPolicyOut | "new" | null>(null);
  if (tenants.isPending || providers.isPending) return <Skeleton className="h-48 w-full" />;

  const models: ModelOption[] = (providers.data ?? []).flatMap((p) =>
    p.enabled
      ? p.models
          .filter((m) => m.enabled)
          .map((m) => ({ id: m.id, label: `${p.name} / ${m.label || m.model}` }))
      : [],
  );
  const labelOf = new Map(models.map((m) => [m.id, m.label]));
  const list = tenants.data ?? [];

  const close = async (tenant: AiTenantPolicyOut) => {
    const ok = await confirmDialog({
      title: t.tenantDeleteTitle(tenant.tenant_id),
      description: t.tenantDeleteBody(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (ok) remove.mutate(tenant.tenant_id, { onError: (e) => toast.error(e.message) });
  };

  return (
    <div className="max-w-5xl space-y-4" data-slot="tenants-tab">
      <p className="text-muted-foreground text-sm">{t.tenantsHint()}</p>
      <div className="flex items-center">
        <div className="flex-1" />
        <Button onClick={() => setEditing("new")}>
          <Plus /> {t.tenantAdd()}
        </Button>
      </div>
      {list.length === 0 ? (
        <p className="text-muted-foreground text-sm" data-slot="no-tenants">
          {t.tenantsEmpty()}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t.tenantColId()}</TableHead>
              <TableHead>{t.tenantColStatus()}</TableHead>
              <TableHead>{t.tenantColModels()}</TableHead>
              <TableHead>{t.tenantColQuota()}</TableHead>
              <TableHead>{t.tenantColUsed()}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((tenant) => (
              <TableRow key={tenant.tenant_id} data-tenant={tenant.tenant_id}>
                <TableCell className="align-top">
                  <div className="font-mono text-sm">{tenant.tenant_id}</div>
                  {tenant.has_users ? null : (
                    <p className="text-destructive text-xs" data-slot="warn-no-users">
                      {t.tenantNoUsers()}
                    </p>
                  )}
                  {tenant.query_replica_ready ? null : (
                    <p className="text-destructive text-xs" data-slot="warn-no-replica">
                      {t.tenantNoReplica()}
                    </p>
                  )}
                </TableCell>
                <TableCell className="align-top">
                  <Badge variant={tenant.enabled ? "default" : "secondary"}>
                    {tenant.enabled ? t.tenantOn() : t.tenantOff()}
                  </Badge>
                </TableCell>
                <TableCell className="align-top text-sm">
                  {tenant.model_ids.map((id) => labelOf.get(id) ?? `#${id}`).join("、") || "—"}
                </TableCell>
                <TableCell className="align-top text-sm">
                  {tenant.daily_token_quota === null
                    ? t.unlimited()
                    : tenant.daily_token_quota.toLocaleString()}
                </TableCell>
                <TableCell className="align-top text-sm">
                  {(tenant.used_today ?? 0).toLocaleString()}
                </TableCell>
                <TableCell className="space-x-1 text-right align-top">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(tenant)}>
                    {t.edit()}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void close(tenant)}>
                    {t.delete()}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing ? (
        <TenantDialog
          key={editing === "new" ? "new" : editing.tenant_id}
          tenant={editing === "new" ? null : editing}
          models={models}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
