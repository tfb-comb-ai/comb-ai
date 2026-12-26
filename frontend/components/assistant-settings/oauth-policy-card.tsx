"use client";







import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { translate } from "@/i18n/runtime";
import {
  expandScopes,
  SCOPE_GROUPS,
  scopeText,
  useOAuthPolicy,
  useSaveOAuthPolicy,
} from "@/lib/mcp-oauth";
import { memberScopesValue, parseTrustedHosts } from "@/lib/oauth-policy";


export function OAuthPolicySection() {
  const policy = useOAuthPolicy();
  const save = useSaveOAuthPolicy();
  const [hostsText, setHostsText] = useState("");
  const loaded = policy.data;

  const savedHosts = loaded ? (loaded.trusted_hosts ?? []).join("\n") : null;
  useEffect(() => {
    if (savedHosts !== null) setHostsText(savedHosts);
  }, [savedHosts]);
  if (policy.isPending) return <Skeleton className="h-32 w-full" />;
  if (!loaded) return null;
  const readOnly = !loaded.oauth_enabled || !loaded.tenant_enabled;
  const done = {
    onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
    onError: (e: Error) => toast.error(e.message),
  };
  const checked =
    loaded.member_scopes == null ? [...SCOPE_GROUPS] : expandScopes(loaded.member_scopes);
  const parsed = parseTrustedHosts(hostsText);
  const hostsChanged = parsed.hosts.join("\n") !== (loaded.trusted_hosts ?? []).join("\n");
  const busy = save.isPending || readOnly;

  return (
    <div className="space-y-4" data-slot="oauth-policy">
      <div>
        <p className="text-sm font-medium">{translate("host:m_d7c98a1083a6")}</p>
        <p className="text-muted-foreground text-xs">{translate("host:m_66ea6289d714")}</p>
      </div>
      {readOnly ? (
        <Alert data-slot="oauth-policy-readonly">
          <AlertDescription>
            {!loaded.oauth_enabled
              ? translate("host:m_2f6b57f2cef5")
              : translate("host:m_a3d3a6e1d078")}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm">{translate("host:m_ac86a79282b8")}</p>
          <p className="text-muted-foreground text-xs">{translate("host:m_d758e9d54cd5")}</p>
        </div>
        <Switch
          aria-label={translate("host:m_ac86a79282b8")}
          data-slot="oauth-policy-member-consent"
          checked={loaded.member_consent ?? true}
          disabled={busy}
          onCheckedChange={(member_consent) => save.mutate({ member_consent }, done)}
        />
      </div>

      <div className="space-y-1.5" data-slot="oauth-policy-member-scopes">
        <p className="text-sm">{translate("host:m_d1f23fa3ffec")}</p>
        <p className="text-muted-foreground text-xs">{translate("host:m_d92ee979ab42")}</p>
        <ul className="space-y-1 text-sm">
          {SCOPE_GROUPS.map((scope) => {
            const on = checked.includes(scope);
            return (
              <li key={scope}>
                <label className="flex cursor-pointer gap-2">
                  <Checkbox
                    className="mt-0.5"
                    data-scope={scope}
                    checked={on}

                    disabled={busy || (on && checked.length === 1)}
                    onCheckedChange={(next) =>
                      save.mutate(
                        {
                          member_scopes: memberScopesValue(
                            next === true
                              ? [...checked, scope]
                              : checked.filter((g) => g !== scope),
                          ),
                        },
                        done,
                      )
                    }
                  />
                  <span>{scopeText(scope)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-1.5">
        <p className="text-sm">{translate("host:m_6c75152ee087")}</p>
        <p className="text-muted-foreground text-xs">{translate("host:m_0c3831b3ad65")}</p>
        <Textarea
          data-slot="oauth-policy-hosts"
          rows={3}
          className="figure text-xs"
          value={hostsText}
          disabled={busy}
          placeholder="claude.ai"
          onChange={(e) => setHostsText(e.target.value)}
        />
        {parsed.invalid.length > 0 ? (
          <p className="text-destructive text-xs" data-slot="oauth-policy-hosts-invalid">
            {translate("host:m_4662b3f3345d", {
              v0: parsed.invalid.join("、"),
            })}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            data-slot="oauth-policy-hosts-save"
            disabled={busy || !hostsChanged || parsed.invalid.length > 0}
            onClick={() => save.mutate({ trusted_hosts: parsed.hosts }, done)}
          >
            {translate("host:m_4be112e6939b")}
          </Button>
        </div>
      </div>
    </div>
  );
}


export function OAuthPolicyCard() {
  return (
    <Card className="max-w-4xl" data-slot="oauth-policy-card">
      <CardHeader>
        <CardTitle>{translate("host:m_f1658c9b8044")}</CardTitle>
        <p className="text-muted-foreground text-sm">{translate("host:m_bc6daacc0f4e")}</p>
      </CardHeader>
      <CardContent>
        <OAuthPolicySection />
      </CardContent>
    </Card>
  );
}
