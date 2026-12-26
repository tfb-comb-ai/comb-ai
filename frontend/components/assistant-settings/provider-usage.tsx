"use client";

import { translate } from "@/i18n/runtime";
import type { AiProviderDiscovery } from "@/lib/contracts.gen";

export function ProviderUsage({ data }: { data: AiProviderDiscovery }) {
  const balances = data.balances?.length ? data.balances : data.usage ? [data.usage] : [];
  const unitLabel = (unit: string | undefined) =>
    unit === "quota"
      ? translate("host:aiCatalog.quotaUnit")
      : unit === "balance"
        ? translate("host:aiCatalog.balanceUnit")
        : unit || "";
  return (
    <div className="text-muted-foreground flex flex-col gap-1 text-xs">
      {balances.map((balance, index) => (
        <p key={index}>
          {balance.total_used != null
            ? translate("host:aiCatalog.usedAmount", {
                value: balance.total_used,
                unit: unitLabel(balance.unit),
              })
            : null}
          {balance.total_used != null ? " · " : ""}
          {translate("host:aiCatalog.remainingAmount", {
            value: balance.unlimited
              ? translate("host:aiCatalog.unlimited")
              : (balance.total_available ?? "—"),
            unit: balance.unlimited ? "" : unitLabel(balance.unit),
          })}
        </p>
      ))}
      {data.quotas?.map((quota, index) => (
        <p key={index}>
          {translate(`host:aiCatalog.period.${quota.label}`)}
          {" · "}
          {quota.remaining != null
            ? translate("host:aiCatalog.remainingAmount", {
                value: quota.remaining,
                unit: unitLabel(quota.unit),
              })
            : "—"}
          {quota.used != null
            ? ` · ${translate("host:aiCatalog.usedAmount", { value: quota.used, unit: unitLabel(quota.unit) })}`
            : ""}
          {quota.reset_at
            ? ` · ${translate("host:aiCatalog.resetsAt", { date: new Date(quota.reset_at).toLocaleString() })}`
            : ""}
        </p>
      ))}
    </div>
  );
}
