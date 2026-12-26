"use client";

import type { ReactNode } from "react";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { PermissionExplanation } from "@/lib/contracts.gen";

export function GovernancePanel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card data-governance-panel className="min-w-0">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

export function GovernanceError({ error, retry }: { error: Error | null; retry?: () => void }) {
  return error ? (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center gap-3">
        <span className="break-words">{error.message}</span>
        {retry && (
          <Button size="sm" variant="outline" onClick={retry}>
            {t("common:settings.retry")}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  ) : null;
}

const resources: Record<string, string> = {
  models: "model",
  datasets: "collection",
  workflows: "workflow",
  tables: "table",
  reports: "report",
  connections: "connection",
  credentials: "credential",
  variables: "variable_group",
  folders: "folder",
  members: "member",
  domains: "domain",
  rowpolicy: "row_policy",
  roles: "role",
  groups: "group",
  access: "access",
  space: "space",
  code: "code",
};
export function capabilityLabel(id: string) {
  const [resource, action] = id.split(".");
  return t("common:settings.permissionLabel", {
    resource: t(`common:settings.kind.${resources[resource] ?? resource}`),
    action: t(`common:settings.action.${action}`),
  });
}

export function SelectionChecks({
  options,
  selected,
  onChange,
  disabled = false,
}: {
  options: { id: string; label: string; disabled?: boolean; detail?: string }[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      {options.map((option) => (
        <Label
          key={option.id}
          className="hover:bg-accent/40 flex min-w-0 items-start gap-3 rounded-md border p-3 font-normal"
        >
          <Checkbox
            checked={selected.includes(option.id)}
            disabled={disabled || option.disabled}
            onCheckedChange={(checked) =>
              onChange(
                checked === true
                  ? [...new Set([...selected, option.id])]
                  : selected.filter((id) => id !== option.id),
              )
            }
          />
          <span className="min-w-0 leading-5 break-words">
            <span>{option.label}</span>
            {option.detail && (
              <span className="text-muted-foreground mt-1 block text-xs">{option.detail}</span>
            )}
          </span>
        </Label>
      ))}
    </div>
  );
}

export function PermissionsExplanation({ explanation }: { explanation: PermissionExplanation[] }) {
  useLocale();
  return (
    <div className="grid min-w-0 gap-2">
      {explanation.map((item) => (
        <div
          key={item.action}
          className="flex flex-wrap items-start justify-between gap-2 rounded-md border p-3 text-sm"
        >
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t(`common:settings.action.${item.action}`)}</p>
            <p className="text-muted-foreground mt-1 text-xs break-words">
              {item.sources.length
                ? item.sources
                    .map(
                      (source) =>
                        `${t(`common:settings.source.${source.kind}`)}${source.name && !["owner", "legacy", "shared"].includes(source.kind) ? ` · ${source.name}` : ""}`,
                    )
                    .join(" / ")
                : t("common:settings.noSource")}
            </p>
            {item.sources
              .filter((source) => source.effect === "deny")
              .map((source, index) => (
                <Badge
                  key={`${source.kind}:${source.id}:${index}`}
                  variant="destructive"
                  className="mt-1"
                >
                  {t("common:settings.folderPermissions.sourceDeny")}
                  {source.name && <span className="break-words"> · {source.name}</span>}
                </Badge>
              ))}
            {!item.allowed && (
              <p className="text-muted-foreground mt-1 text-xs">
                {item.reason_key === "element_disabled"
                  ? t("common:settings.switches.disabledReason")
                  : item.reason_key === "explicit_deny"
                    ? t("common:settings.folderPermissions.explicitDeny")
                    : !item.platform_allowed
                      ? t("common:settings.platformGate")
                      : item.reason_key === "shared_restriction"
                        ? t("common:settings.sharedSourceHelp")
                        : !item.operation_allowed
                          ? t("common:settings.operationMissing")
                          : t("common:settings.resourceMissing")}
              </p>
            )}
          </div>
          <Badge variant={item.allowed ? "secondary" : "outline"}>
            {t(item.allowed ? "common:settings.allowed" : "common:settings.denied")}
          </Badge>
        </div>
      ))}
    </div>
  );
}
