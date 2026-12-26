"use client";


import { ShieldAlert, ShieldCheck } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { translate } from "@/i18n/runtime";
import type { OAuthConsentInfo } from "@/lib/contracts.gen";
import { scopeShort, scopeText } from "@/lib/mcp-oauth";


export function PolicyLimits({
  info,
}: {
  info: Pick<OAuthConsentInfo, "groups" | "limits" | "can_approve">;
}) {
  const limits = info.limits ?? [];
  if (limits.length === 0) return null;
  const names = (scopes: readonly string[] | undefined) =>
    (scopes ?? []).map(scopeShort).join("、");
  return (
    <Alert
      variant={info.can_approve === false ? "destructive" : "default"}
      data-slot="consent-limits"
    >
      <ShieldAlert />
      <AlertDescription className="space-y-1">
        {limits.map((limit) =>
          limit.rule === "member_consent_off" ? (
            <p key={limit.rule} data-rule={limit.rule}>
              {translate("host:m_de380fbdcf61")}
            </p>
          ) : (
            <p key={limit.rule} data-rule={limit.rule}>
              {(info.groups ?? []).length === 0
                ? translate("host:m_0a77cf4e6c0c", {
                    v0: names(limit.allowed),
                  })
                : translate("host:m_25e8c8720afd", {
                    v0: names(limit.allowed),
                    v1: names(limit.dropped),
                  })}{" "}
              {translate("host:m_b738c2b912df")}
            </p>
          ),
        )}
      </AlertDescription>
    </Alert>
  );
}


export function ScopeChecklist({
  groups,
  fallback = [],
  kept,
  onChange,
  busy,
}: {
  groups: readonly string[];
  fallback?: readonly string[];
  kept: readonly string[];
  onChange: (next: string[]) => void;
  busy: boolean;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{translate("host:m_006ea137e087")}</p>
      {groups.length > 1 ? (
        <ul className="space-y-1.5 text-sm" data-slot="consent-scopes">
          {groups.map((scope) => {
            const on = kept.includes(scope);

            const last = on && kept.length === 1;
            return (
              <li key={scope}>
                <label className="flex cursor-pointer gap-2">
                  <Checkbox
                    className="mt-0.5"
                    data-scope={scope}
                    checked={on}
                    disabled={busy || last}
                    onCheckedChange={(value) =>
                      onChange(
                        value === true
                          ? groups.filter((g) => g === scope || kept.includes(g))
                          : kept.filter((g) => g !== scope),
                      )
                    }
                  />
                  <span>{scopeText(scope)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {(groups.length ? groups : fallback).map((scope) => (
            <li key={scope} className="flex gap-2">
              <ShieldCheck className="text-primary mt-0.5 size-4 shrink-0" />
              <span>{scopeText(scope)}</span>
            </li>
          ))}
        </ul>
      )}
      {groups.length > 1 && (
        <p className="text-muted-foreground text-xs">{translate("host:m_597430f69415")}</p>
      )}
    </div>
  );
}
