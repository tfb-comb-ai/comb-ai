"use client";

import { Plug, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { translate } from "@/i18n/runtime";
import { confirmDialog } from "@/lib/confirm";
import { formatInstant } from "@/lib/format";
import { scopeText, useMyOAuthGrants, useRevokeOAuthGrant } from "@/lib/mcp-oauth";
import { filterGrants, GRANT_SEARCH_FROM } from "@/lib/mcp-oauth-list";




export function OAuthAppsCard() {
  const grants = useMyOAuthGrants();
  const revoke = useRevokeOAuthGrant();
  const [query, setQuery] = useState("");
  const all = useMemo(() => grants.data ?? [], [grants.data]);
  const searchable = all.length >= GRANT_SEARCH_FROM;
  const list = useMemo(
    () => (searchable ? filterGrants(all, query) : all),
    [all, query, searchable],
  );
  const unknown = translate("host:m_7450cc5b16e2");

  const onRevoke = async (clientId: string, name: string) => {
    const ok = await confirmDialog({
      title: translate("host:m_12b53e80c333", { v0: name }),
      description: translate("host:m_5026f58c9a96"),
      confirmLabel: translate("host:m_926a50b98ece"),
      cancelLabel: translate("host:m_2cd0f3be8738"),
      destructive: true,
    });
    if (!ok) return;
    revoke.mutate(clientId, {
      onSuccess: () => toast.success(translate("host:m_fef96e34f77b")),
      onError: (e) => toast.error(e.message),
    });
  };

  return (
    <Card data-slot="oauth-apps">
      <CardHeader>
        <CardTitle className="text-base">{translate("host:m_461d21f6c732")}</CardTitle>
        <CardDescription>
          {translate("host:m_d0c737aa4f33")} {translate("host:m_0228c5702cea")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {all.length === 0 && !grants.isPending ? (
          <p className="text-muted-foreground text-sm">{translate("host:m_46aa7c7f984d")}</p>
        ) : null}
        {searchable ? (
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              data-slot="oauth-apps-search"
              className="pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={translate("host:m_99c5c925484a")}
            />
          </div>
        ) : null}
        <div className="max-h-[32rem] space-y-2 overflow-y-auto" data-slot="oauth-apps-list">
          {searchable && list.length === 0 ? (
            <p className="text-muted-foreground text-sm">{translate("host:m_ac21b0d08ff3")}</p>
          ) : null}
          {list.map((g) => (
            <div
              key={g.client_id}
              className="flex items-start gap-2 rounded-lg border px-3 py-2"
              data-client={g.client_id}
            >
              <Plug className="text-muted-foreground mt-0.5 size-4 shrink-0" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="truncate text-sm">
                  {g.client_name}
                  <span className="text-muted-foreground ml-2 text-xs">
                    {g.redirect_hosts.join(", ")}
                  </span>
                </p>
                <p className="truncate text-xs" title={g.device ?? undefined}>
                  {translate("host:m_cd0e1ea3dc5d", { v0: g.device ?? unknown })}
                </p>
                <p className="figure text-muted-foreground truncate text-xs">
                  {translate("host:m_34da9e94dfca", { v0: g.authorized_ip ?? unknown })} ·{" "}
                  {translate("host:m_0af131a26f4e", { v0: g.client_created_ip ?? unknown })}
                </p>
                <p className="text-muted-foreground truncate text-xs">
                  {g.scopes.map(scopeText).join(" · ")}
                </p>
                <p className="figure text-muted-foreground truncate text-xs">
                  {translate("host:m_269904356e81", { v0: formatInstant(g.created_at) })} ·{" "}
                  {g.last_used_at
                    ? translate("host:m_e3b9701342d1", { v0: formatInstant(g.last_used_at) })
                    : translate("host:m_2084c18ac3c1")}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => void onRevoke(g.client_id, g.client_name)}
              >
                {translate("host:m_926a50b98ece")}
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
