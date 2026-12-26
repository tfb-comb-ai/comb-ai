"use client";

import { ChevronDown, Copy, Search, Trash2 } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { OAuthPolicySection } from "@/components/assistant-settings/oauth-policy-card";
import { UserRef } from "@/components/user-ref";
import { translate } from "@/i18n/runtime";
import { confirmDialog } from "@/lib/confirm";
import { formatInstant } from "@/lib/format";
import type { OAuthClientOut, OAuthClientUser } from "@/lib/contracts.gen";
import { useLoginProviders } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import {
  expandScopes,
  SCOPE_GROUPS,
  scopeShort,
  useMcpOAuthSettings,
  useOAuthClientActions,
  useOAuthClients,
  useSaveMcpOAuthSettings,
} from "@/lib/mcp-oauth";
import {
  CLIENT_FILTERS,
  type ClientFilter,
  clientSummary,
  filterClients,
  filterCounts,
  usersPreview,
} from "@/lib/mcp-oauth-list";

const PLATFORM_LOGIN = "__platform__";



function ScopeLimit({
  value,
  disabled,
  onChange,
}: {
  value: string[] | null;
  disabled: boolean;
  onChange: (next: string[] | null) => void;
}) {
  const on = value === null ? [...SCOPE_GROUPS] : expandScopes(value);
  return (
    <div
      className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
      data-slot="mcp-oauth-scope-limit"
      title={translate("host:m_331395b4d35f")}
    >
      <span className="text-muted-foreground">{translate("host:m_e192022ec830")}</span>
      {SCOPE_GROUPS.map((scope) => {
        const checked = on.includes(scope);
        return (
          <label key={scope} className="flex items-center gap-1">
            <Checkbox
              data-scope={scope}
              checked={checked}
              disabled={disabled || (checked && on.length === 1)}
              onCheckedChange={(next) => {
                const kept = SCOPE_GROUPS.filter((g) =>
                  g === scope ? next === true : on.includes(g),
                );
                onChange(kept.length === SCOPE_GROUPS.length ? null : kept);
              }}
            />
            {scopeShort(scope)}
          </label>
        );
      })}
    </div>
  );
}

const FILTER_LABEL: Record<ClientFilter, () => string> = {
  active: () => translate("host:m_d4b469f87c13"),
  all: () => translate("host:m_5c55a67935af"),
  blocked: () => translate("host:m_7e661099d5c6"),
  unused: () => translate("host:m_05b44ace8d0d"),
};

type ClientActions = ReturnType<typeof useOAuthClientActions>;



function ClientsDialog({
  open,
  onOpenChange,
  clients,
  actions,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: OAuthClientOut[];
  actions: ClientActions;
  onRemove: (clientId: string, name: string, cimd: boolean) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ClientFilter>("active");
  const counts = useMemo(() => filterCounts(clients), [clients]);
  const shown = useMemo(() => filterClients(clients, filter, query), [clients, filter, query]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl" data-mcp-oauth-clients="">
        <DialogHeader>
          <DialogTitle>{translate("host:m_a319406f461e")}</DialogTitle>
          <DialogDescription>{translate("host:m_c45f45819d7d")}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            data-slot="mcp-oauth-clients-search"
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={translate("host:m_d4d72060eadd")}
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" data-slot="mcp-oauth-clients-filter">
          {CLIENT_FILTERS.map((f) => (
            <Button
              key={f}
              size="sm"
              variant={filter === f ? "secondary" : "ghost"}
              aria-pressed={filter === f}
              data-filter={f}
              onClick={() => setFilter(f)}
            >
              {FILTER_LABEL[f]()}
              <span className="figure text-muted-foreground ml-1 text-xs">{counts[f]}</span>
            </Button>
          ))}
        </div>
        <div className="h-[60vh] overflow-y-auto rounded-lg border">
          {shown.length === 0 ? (
            <p className="text-muted-foreground p-6 text-center text-sm">
              {clients.length === 0
                ? translate("host:m_cd1b8a8f167f")
                : translate("host:m_9590dabf38da")}
            </p>
          ) : (
            <ul className="divide-y" data-slot="mcp-oauth-clients">
              {shown.map((c) => (
                <ClientRow key={c.client_id} client={c} actions={actions} onRemove={onRemove} />
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function userTitle(u: OAuthClientUser): string {
  return u.email ? `${u.name} <${u.email}>` : u.name;
}

function ClientRow({
  client: c,
  actions,
  onRemove,
}: {
  client: OAuthClientOut;
  actions: ClientActions;
  onRemove: (clientId: string, name: string, cimd: boolean) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const users = c.users ?? [];
  const { head, rest } = usersPreview(users);
  const fail = { onError: (e: Error) => toast.error(e.message) };
  return (
    <li className="flex items-start gap-3 px-3 py-2.5" data-client={c.client_id}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="truncate text-sm" title={c.client_id}>
          {c.client_name}
          <Badge variant="outline" className="ml-1.5 rounded-sm text-[10px]">
            {c.source === "cimd"
              ? translate("host:m_9006976c7b73")
              : translate("host:m_d82dcf2b7caf")}
          </Badge>
          {c.verified ? (
            <Badge
              variant="outline"
              className="ml-1.5 rounded-sm text-[10px]"
              data-slot="mcp-oauth-client-verified"
              title={translate("host:m_fffce6b98ff3")}
            >
              {translate("host:m_62f00d20ca45")}
            </Badge>
          ) : null}
          {c.trusted_by_policy ? (
            <Badge
              variant="secondary"
              className="ml-1.5 rounded-sm text-[10px]"
              data-slot="mcp-oauth-client-policy-trusted"
              title={translate("host:m_7c5747435b8d")}
            >
              {translate("host:m_eab631e3b96f")}
            </Badge>
          ) : null}
          {c.blocked ? (
            <Badge variant="destructive" className="ml-1.5 rounded-sm text-[10px]">
              {translate("host:m_7e661099d5c6")}
            </Badge>
          ) : null}
        </p>
        <p className="figure text-muted-foreground text-xs">
          {c.redirect_hosts.join(", ")} ·{" "}
          {translate("host:m_4732625b10b7", { v0: formatInstant(c.created_at) })} ·{" "}
          {c.created_ip
            ? translate("host:m_856989a58b58", { v0: c.created_ip })
            : translate("host:m_e628ed6f5010")}{" "}
          ·{" "}
          {c.last_used_at
            ? translate("host:m_e3b9701342d1", { v0: formatInstant(c.last_used_at) })
            : translate("host:m_2084c18ac3c1")}{" "}
          · {translate("host:m_af558f2ed4bc", { v0: String(c.active_grants ?? 0) })}
        </p>
        <p className="figure text-muted-foreground truncate text-[11px]">{c.client_id}</p>
        <div
          className="flex flex-wrap items-center gap-x-1.5 text-xs"
          data-slot="mcp-oauth-client-users"
        >
          <span className="text-muted-foreground">{translate("host:m_7f42411db987")}</span>
          {users.length === 0 ? (
            <span className="text-muted-foreground">{translate("host:m_417889afdd79")}</span>
          ) : (
            <>
              <span className="truncate" title={users.map(userTitle).join("\n")}>
                {head.map((u, index) => (
                  <Fragment key={u.user_id}>
                    {index > 0 && "、"}
                    <UserRef id={u.user_id} name={u.name} />
                  </Fragment>
                ))}
              </span>
              <button
                type="button"
                className="text-primary inline-flex items-center gap-0.5 hover:underline"
                aria-expanded={expanded}
                data-slot="mcp-oauth-client-users-toggle"
                onClick={() => setExpanded((v) => !v)}
              >
                {rest > 0
                  ? translate("host:m_e46232397533", { v0: String(rest) })
                  : translate("host:m_979a332955c8")}
                <ChevronDown
                  className={cn("size-3 transition-transform", expanded && "rotate-180")}
                />
              </button>
            </>
          )}
        </div>
        {expanded && users.length > 0 ? (
          <ul
            className="bg-muted/40 mt-1 space-y-1 rounded-md px-2 py-1.5 text-xs"
            data-slot="mcp-oauth-client-user-list"
          >
            {users.map((u) => (
              <li key={u.user_id} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">
                  <UserRef id={u.user_id} name={u.name} />
                </span>
                {u.email ? <span className="text-muted-foreground">{u.email}</span> : null}
                <span className="text-muted-foreground">
                  {(u.scopes ?? []).map(scopeShort).join(" · ")}
                </span>
                <span className="figure text-muted-foreground">
                  {u.last_used_at
                    ? translate("host:m_e3b9701342d1", { v0: formatInstant(u.last_used_at) })
                    : translate("host:m_2084c18ac3c1")}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {c.blocked ? null : (
          <ScopeLimit
            value={c.max_scopes ?? null}
            disabled={actions.scopes.isPending}
            onChange={(max_scopes) =>
              actions.scopes.mutate({ client_id: c.client_id, max_scopes }, fail)
            }
          />
        )}
      </div>
      {c.blocked ? (
        <Button
          variant="outline"
          size="sm"
          disabled={actions.block.isPending}
          onClick={() => actions.block.mutate({ client_id: c.client_id, blocked: false }, fail)}
        >
          {translate("host:m_62cad15b591f")}
        </Button>
      ) : null}
      {c.blocked ? null : (
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-destructive size-8 shrink-0"
          aria-label={translate("host:m_2f9daa828907")}
          onClick={() => void onRemove(c.client_id, c.client_name, c.source === "cimd")}
        >
          <Trash2 className="size-4" />
        </Button>
      )}
    </li>
  );
}








export function McpOAuthCard() {
  const settings = useMcpOAuthSettings();
  const save = useSaveMcpOAuthSettings();
  const clients = useOAuthClients();
  const actions = useOAuthClientActions();
  const providers = useLoginProviders();
  const [managing, setManaging] = useState(false);
  if (settings.isPending) return <Skeleton className="h-40 w-full" />;
  const current = settings.data;
  if (!current) return null;
  const summary = clientSummary(clients.data ?? []);
  const saved = {
    onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
    onError: (e: Error) => toast.error(e.message),
  };

  const remove = async (clientId: string, name: string, cimd: boolean) => {
    const ok = await confirmDialog({
      title: translate("host:m_a65d886bdd1c", { v0: name }),

      description: cimd ? translate("host:m_1a42702d4209") : translate("host:m_24dc7d8a07e4"),
      confirmLabel: translate("host:m_2f9daa828907"),
      cancelLabel: translate("host:m_2cd0f3be8738"),
      destructive: true,
    });
    if (ok) actions.remove.mutate(clientId, { onError: (e) => toast.error(e.message) });
  };

  return (
    <Card data-slot="mcp-oauth">
      <CardHeader>
        <CardTitle>{translate("host:m_254f3dd15d02")}</CardTitle>
        <p className="text-muted-foreground text-sm">{translate("host:m_c0585b162d5c")}</p>
      </CardHeader>
      <CardContent className="space-y-5">
        {!current.issuer && (
          <Alert>
            <AlertDescription>{translate("host:m_016d63bed4d6")}</AlertDescription>
          </Alert>
        )}
        <div className="flex items-center justify-between gap-4">
          <span className="text-sm font-medium">{translate("host:m_0afe3414bc13")}</span>
          <Switch
            aria-label={translate("host:m_0afe3414bc13")}
            data-slot="mcp-oauth-enabled"
            checked={current.enabled}
            disabled={save.isPending || !current.issuer}
            onCheckedChange={(enabled) => save.mutate({ enabled }, saved)}
          />
        </div>

        {(current.resources ?? []).length > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{translate("host:m_1e471e1dde77")}</p>
            {(current.resources ?? []).map((url) => (
              <div key={url} className="flex items-center gap-2">
                <code className="figure bg-muted min-w-0 flex-1 truncate rounded px-2 py-1 text-xs">
                  {url}
                </code>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label={translate("host:m_63d90d977348")}
                  onClick={() => {
                    void navigator.clipboard?.writeText(url);
                    toast.success(translate("host:m_8f6f8d979c98"));
                  }}
                >
                  <Copy className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium">{translate("host:m_06c495c3ceb3")}</p>
            <p className="text-muted-foreground text-xs">{translate("host:m_b1999ba37a79")}</p>
          </div>
          <Select
            value={current.default_login_provider ?? PLATFORM_LOGIN}
            onValueChange={(value) =>
              save.mutate(
                { default_login_provider: value === PLATFORM_LOGIN ? null : value },
                saved,
              )
            }
          >
            <SelectTrigger className="w-48" data-slot="mcp-oauth-login">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={PLATFORM_LOGIN}>{translate("host:m_edafc8c8638f")}</SelectItem>
              {(providers.data ?? []).map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.display_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2" data-slot="mcp-oauth-clients-summary">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium">{translate("host:m_dcb1b89fd073")}</p>
              <p className="text-muted-foreground text-xs">
                {clients.isPending
                  ? "…"
                  : translate("host:m_8e82df9b73c0", {
                      v0: String(summary.total),
                      v1: String(summary.inUse),
                    })}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              data-slot="mcp-oauth-manage"
              disabled={clients.isPending}
              onClick={() => setManaging(true)}
            >
              {translate("host:m_a319406f461e")}
            </Button>
          </div>
        </div>
        <div className="border-t pt-4">
          <OAuthPolicySection />
        </div>
        <ClientsDialog
          open={managing}
          onOpenChange={setManaging}
          clients={clients.data ?? []}
          actions={actions}
          onRemove={remove}
        />
      </CardContent>
    </Card>
  );
}
