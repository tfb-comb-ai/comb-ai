"use client";

import { UserRef } from "@/components/user-ref";
import { ContentGuardEvents } from "@/components/assistant-settings/content-guard-events";
import { Download } from "@/components/icons/animated";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { useAdminUsage, useToolStats, type UsageGroup } from "@/lib/assistant/admin-hooks";
import { t } from "@/lib/assistant/text";
import { toolStatRows } from "@/lib/assistant/tool-stats";
import { usageCsv } from "@/lib/assistant/usage-csv";
import { saveToDownloadCenter } from "@/lib/download-center";
import { useWhoAmI } from "@/lib/hooks";
import { useFeature } from "@/lib/license";
import { DEFAULT_TENANT } from "@/lib/settings-navigation";


export function UsageTab() {
  const { locale: uiLocale } = useLocale();
  const [group, setGroup] = useState<UsageGroup>("user");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const usage = useAdminUsage(group, since, until);
  const toolStats = useFeature("assistant_admin");
  const operator = useWhoAmI().data?.tenant_id === DEFAULT_TENANT;
  const groups: [UsageGroup, string, string][] = [
    ["user", t.groupUser(), t.userLabel()],
    ["day", t.groupDay(), t.dayLabel()],
    ["model", t.groupModel(), t.modelLabel()],

    ...(operator
      ? [["tenant", t.groupTenant(), t.tenantNoun()] as [UsageGroup, string, string]]
      : []),
  ];
  const keyLabel = groups.find(([g]) => g === group)![2];
  const number = new Intl.NumberFormat(uiLocale);
  const report = usage.data;

  return (
    <div className="max-w-4xl space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <span className="text-muted-foreground text-xs">{t.groupBy()}</span>
        {groups.map(([value, label]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={group === value ? "secondary" : "outline"}
            aria-pressed={group === value}
            onClick={() => setGroup(value)}
          >
            {label}
          </Button>
        ))}
        <label className="text-muted-foreground flex items-center gap-1 text-xs">
          {t.sinceLabel()}
          <Input
            type="date"
            className="w-36"
            value={since}
            onChange={(e) => setSince(e.target.value)}
          />
        </label>
        <label className="text-muted-foreground flex items-center gap-1 text-xs">
          {t.untilLabel()}
          <Input
            type="date"
            className="w-36"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
        <div className="flex-1" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!report || report.rows.length === 0}
          onClick={() =>
            report &&
            void saveToDownloadCenter(
              usageCsv(
                report.rows,
                { user: "user_id", day: "date", model: "model", tenant: "tenant_id" }[group],
                group === "user" ? t.userLabel() : undefined,
              ),
              `ai-usage-${report.from}-${report.to}.csv`,
              "text/csv;charset=utf-8",
            )
          }
        >
          <Download /> {t.downloadCsv()}
        </Button>
      </div>
      {usage.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {report ? (
        <>
          <p className="text-muted-foreground text-xs">
            {report.from} – {report.to} ·{" "}
            {t.dailyQuotaLine(
              report.daily_token_quota === null || report.daily_token_quota === undefined
                ? t.unlimited()
                : number.format(report.daily_token_quota),
            )}
          </p>
          {report.tenant_daily_token_quota != null || (report.tenant_used_today ?? 0) > 0 ? (
            <p className="text-muted-foreground text-xs" data-slot="tenant-quota-line">
              {t.tenantQuotaLine(
                number.format(report.tenant_used_today ?? 0),
                report.tenant_daily_token_quota == null
                  ? t.unlimited()
                  : number.format(report.tenant_daily_token_quota),
              )}
            </p>
          ) : null}
          {report.rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t.noUsage()}</p>
          ) : (
            <table className="w-full text-sm" data-slot="usage-table">
              <thead className="text-muted-foreground text-right text-xs">
                <tr>
                  <th className="py-1 text-left">{keyLabel}</th>
                  <th>{t.inputTokens()}</th>
                  <th>{t.cacheReads()}</th>
                  <th>{t.cacheWrites()}</th>
                  <th>{t.outputTokens()}</th>
                  <th>{t.requestsLabel()}</th>
                  <th>{t.estimatedLabel()}</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.key} className="border-t text-right tabular-nums" data-key={row.key}>
                    <td className="py-1 text-left">
                      {group === "user" ? <UserRef id={row.key} name={row.label} /> : row.label}
                    </td>
                    <td>{number.format(row.input_tokens ?? 0)}</td>
                    <td>{number.format(row.cache_read_tokens ?? 0)}</td>
                    <td>{number.format(row.cache_write_tokens ?? 0)}</td>
                    <td>{number.format(row.output_tokens ?? 0)}</td>
                    <td>{number.format(row.requests ?? 0)}</td>
                    <td>{number.format(row.estimated_requests ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-muted-foreground text-xs">{t.estimatedHint()}</p>
        </>
      ) : null}
      {toolStats ? <ToolStats /> : null}

      {operator ? <ContentGuardEvents /> : null}
    </div>
  );
}


function ToolStats() {
  const { locale: uiLocale } = useLocale();
  const stats = useToolStats();
  const number = new Intl.NumberFormat(uiLocale);
  if (!stats.data) return null;
  const rows = toolStatRows(stats.data, t.toolFailureClass);
  return (
    <section className="space-y-2 pt-4" data-slot="tool-stats">
      <h3 className="text-sm font-medium">{t.toolStatsTitle()}</h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.toolStatsEmpty()}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-muted-foreground text-right text-xs">
            <tr>
              <th className="py-1 text-left">{t.toolStatsTool()}</th>
              <th>{t.toolStatsCalls()}</th>
              <th>{t.toolStatsFailures()}</th>
              <th>{t.toolStatsRate()}</th>
              <th className="text-left">{t.toolStatsTop()}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.tool} className="border-t text-right tabular-nums" data-tool={row.tool}>
                <td className="py-1 text-left">{t.toolTitle(row.tool)}</td>
                <td>{number.format(row.calls)}</td>
                <td>{number.format(row.failures)}</td>
                <td>{row.rate}</td>
                <td className="text-left">{row.top}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
