"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { KeyRound, Link2, ShieldCheck } from "lucide-react";
import { Copy, Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { PageOpeningSettings } from "@/components/settings/page-opening-settings";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ProviderIcon } from "@/components/provider-icon";
import { api, ApiError } from "@/lib/api";
import { startLink } from "@/lib/sso-return";
import { formatInstant } from "@/lib/format";
import { useLoginProviders } from "@/lib/hooks";
import { CONNECT_PATH, NEW_MCP_TOKEN } from "@/lib/connect-ai";
import {
  PAT_DEFAULT_GROUPS,
  SCOPE_GROUPS,
  expandScopes,
  scopeShort,
  scopeText,
  type ScopeGroup,
} from "@/lib/mcp-oauth";
import { ownPasswordEntry } from "@/lib/password-entry";
import { useIdentities, useMyAccount, useSetPassword, useTokens } from "@/lib/user-hooks";

const REQUIRED_RING =
  "user-invalid:border-destructive user-invalid:ring-destructive/20 user-invalid:ring-3 " +
  "user-invalid:focus-visible:border-destructive";

export function ProfileSettings({
  section = "profile",
}: {
  section?: "profile" | "login" | "tokens";
}) {
  const { locale: uiLocale } = useLocale();

  const me = useMyAccount();
  const setPassword = useSetPassword();
  const tokens = useTokens("me");
  const identities = useIdentities("me");
  const providers = useLoginProviders();
  const [password, setLocalPassword] = useState("");
  const [name, setName] = useState("");
  const [days, setDays] = useState("90");

  const [purpose, setPurpose] = useState<"all" | "mcp">("all");
  const [groups, setGroups] = useState<ScopeGroup[]>([...PAT_DEFAULT_GROUPS]);

  const [issued, setIssued] = useState<string | null>(null);



  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || section !== "tokens" || !me.data) return;
    prefilled.current = true;
    if (new URLSearchParams(window.location.search).get("new") !== NEW_MCP_TOKEN) return;
    setPurpose("mcp");
    const input = document.getElementById("t-name");
    input?.scrollIntoView({ block: "center" });
    input?.focus();
  }, [section, me.data]);

  const failed = (error: unknown) =>
    toast.error(translate("host:m_840724e548bd"), {
      description: error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
    });

  if (me.isLoading) return <Skeleton className="h-40 w-full max-w-2xl" />;
  if (me.isError) {
    return (
      <Alert variant="destructive" className="max-w-2xl">
        <AlertTitle>{translate("host:m_0f929a0fb0cf")}</AlertTitle>
        <AlertDescription> {translate("host:m_20a43441a11a")} </AlertDescription>
      </Alert>
    );
  }

  const account = me.data!;
  const passwordEntry = ownPasswordEntry(account);

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <PageHeader
        title={translate(`common:settings.section.${section}`)}
        description={
          section === "tokens" ? translate("host:m_541e51bf4ac7") : translate("host:m_440af81e1739")
        }
      />

      {section === "profile" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{translate("host:m_e8df05872569")}</CardTitle>
            <CardDescription>{translate("host:m_9ae3245c4b87")}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <p className="text-muted-foreground text-xs">{translate("host:m_23e44edc413e")}</p>
              <p className="figure">{account.code}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">{translate("host:m_c47b54e84e79")}</p>
              <p>
                {account.role === "admin"
                  ? translate("host:m_e19796712f1c")
                  : translate("host:m_392a69fb2ef7")}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">{translate("host:m_50b5b1d2abef")}</p>
              <p>{account.display_name || "—"}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">{translate("host:m_73075237fd0f")}</p>
              <p className="figure">{account.email || "—"}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {section === "profile" && (
        <Card>
          <CardHeader>
            <CardTitle>{translate("host:pageOpeningTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            <PageOpeningSettings showHeading={false} />
          </CardContent>
        </Card>
      )}

      {section === "login" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{translate("host:m_80527b7d0f96")}</CardTitle>
            <CardDescription>
              {" "}
              {translate("host:m_109fb42bb2db")}
              <strong>{translate("host:m_700e98789ef0")}</strong>
              {translate("host:m_cd21190029c9")}{" "}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {(identities.list.data ?? []).map((item) => (
              <div key={item.id} className="flex items-center gap-2 rounded-lg border px-3 py-2">
                <ProviderIcon icon={item.icon} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{item.provider_label || item.provider_id}</p>
                  <p className="figure text-muted-foreground truncate text-xs">
                    {item.email || item.subject}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={identities.unlink.isPending}
                  onClick={() =>
                    identities.unlink.mutate(item.id, {
                      onSuccess: () => toast.success(translate("host:m_bd64add6e4c4")),
                      onError: failed,
                    })
                  }
                >
                  {" "}
                  {translate("host:m_3ba0a291df80")}{" "}
                </Button>
              </div>
            ))}


            {(providers.data ?? [])
              .filter((p) => !(identities.list.data ?? []).some((i) => i.provider_id === p.id))
              .map((p) => (
                <div key={p.id} className="flex items-center gap-2 rounded-lg border px-3 py-2">
                  <ProviderIcon icon={p.icon} />
                  <p className="flex-1 truncate text-sm">{p.display_name}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {



                      startLink(p.id, {
                        post: (path) => api.post<{ redirect: string }>(path),
                        here: window.location.pathname + window.location.search,
                        go: (url) => window.location.assign(url),
                      }).catch(failed);
                    }}
                  >
                    <Link2 /> {translate("host:m_3dd97f4d2766")}{" "}
                  </Button>
                </div>
              ))}
            {(providers.data ?? []).length === 0 && (identities.list.data ?? []).length === 0 ? (
              <FieldDescription> {translate("host:m_63a262b1037b")} </FieldDescription>
            ) : null}
          </CardContent>
        </Card>
      )}

      {section === "login" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{translate("host:m_f265a7b34089")}</CardTitle>
            {passwordEntry.kind === "change" && (
              <CardDescription> {translate("host:m_ad500ef7f110")} </CardDescription>
            )}
          </CardHeader>
          <CardContent>
            {passwordEntry.kind === "sso" ? (
              <p className="text-muted-foreground text-sm" data-testid="password-managed-by-sso">
                {translate("host:m_34a0b71b4cfc", { v0: passwordEntry.providers })}
              </p>
            ) : (
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setPassword.mutate(
                    { id: "me", password },
                    {
                      onSuccess: () => {
                        setLocalPassword("");
                        toast.success(translate("host:m_d94fdfa79f77"), {
                          description: translate("host:m_5d5e9cd8b424"),
                        });
                      },
                      onError: failed,
                    },
                  );
                }}
              >
                <Field className="flex-1">
                  <FieldLabel htmlFor="p-new">
                    {" "}
                    {translate("host:m_31950a5dfc55")} <span className="text-destructive">*</span>
                  </FieldLabel>
                  <Input
                    id="p-new"
                    type="password"
                    required
                    minLength={8}
                    className={REQUIRED_RING}
                    placeholder={translate("host:m_d482f263cd9b")}
                    value={password}
                    onChange={(e) => setLocalPassword(e.target.value)}
                  />
                  <FieldDescription>
                    {account.has_password
                      ? translate("host:m_c715bde0735f")
                      : translate("host:m_c07ba92c0830")}
                  </FieldDescription>
                </Field>
                <Button type="submit" disabled={setPassword.isPending}>
                  {setPassword.isPending ? <Spinner /> : <ShieldCheck />}{" "}
                  {translate("host:m_3055a035f0eb")}{" "}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      {section === "tokens" && (

        <Alert data-slot="tokens-ai-hint">
          <AlertDescription>
            <span>
              {translate("host:m_84bb6a7ab944")}{" "}
              <Link href={CONNECT_PATH} className="text-primary underline-offset-4 hover:underline">
                {translate("host:m_feff78e9f545")}
              </Link>
              {translate("host:m_308c2f663b05")}
            </span>
          </AlertDescription>
        </Alert>
      )}

      {section === "tokens" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{translate("host:m_171901a7c1f0")}</CardTitle>
            <CardDescription>
              {" "}
              {translate("host:m_30c4322ddcf3")}{" "}
              <span className="figure">{translate("host:m_252d4bb35b93")}</span>{" "}
              {translate("host:m_ccc5349b9d35")}
              <strong>{translate("host:m_c684f3ea925c")}</strong>
              {translate("host:m_1661f3aa7e7f")}{" "}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {issued ? (
              <Alert>
                <AlertTitle>{translate("host:m_f9ed64fc3762")}</AlertTitle>
                <AlertDescription>
                  <code className="figure text-foreground/80 break-all">{issued}</code>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => {
                      void navigator.clipboard?.writeText(issued);
                      toast.success(translate("host:m_8f6f8d979c98"));
                    }}
                  >
                    <Copy /> {translate("host:m_63d90d977348")}{" "}
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}

            {(tokens.list.data ?? []).map((item) => {
              const expired = item.expires_at ? new Date(item.expires_at) < new Date() : false;
              return (
                <div key={item.id} className="flex items-center gap-2 rounded-lg border px-3 py-2">
                  <KeyRound className="text-muted-foreground size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">
                      {localizedRecordField(item, "name", uiLocale)}
                      {!item.enabled ? (
                        <Badge variant="outline" className="ml-1.5 rounded-sm text-[10px]">
                          {" "}
                          {translate("host:m_fef96e34f77b")}{" "}
                        </Badge>
                      ) : expired ? (
                        <Badge variant="outline" className="ml-1.5 rounded-sm text-[10px]">
                          {" "}
                          {translate("host:m_2fe0e3339ac4")}{" "}
                        </Badge>
                      ) : null}
                      {item.scopes ? (
                        <Badge
                          variant="secondary"
                          className="ml-1.5 rounded-sm text-[10px]"
                          data-slot="token-mcp-only"
                        >
                          {translate("host:m_11a0b4130068")}
                        </Badge>
                      ) : null}
                    </p>
                    {item.scopes ? (
                      <p
                        className="text-muted-foreground truncate text-xs"
                        data-slot="token-scopes"
                      >
                        {expandScopes(item.scopes).map(scopeShort).join(" · ")}
                      </p>
                    ) : null}
                    <p className="figure text-muted-foreground truncate text-xs">
                      {item.prefix}… ·{" "}
                      {item.last_used_at
                        ? translate("host:m_cd194f5a8d0f", { v0: formatInstant(item.last_used_at) })
                        : translate("host:m_2084c18ac3c1")}
                      {item.expires_at
                        ? translate("host:m_75ddcb267fe3", { v0: formatInstant(item.expires_at) })
                        : translate("host:m_8bb07121969d")}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive size-8"
                    aria-label={translate("host:m_2f9daa828907")}
                    disabled={tokens.remove.isPending}
                    onClick={() =>
                      tokens.remove.mutate(item.id, {
                        onSuccess: () => {
                          setIssued(null);
                          toast.success(translate("host:m_077a6d37719a"), {
                            description: translate("host:m_b9dbb826790b"),
                          });
                        },
                        onError: failed,
                      })
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
              );
            })}

            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                tokens.create.mutate(
                  {
                    name,
                    expires_in_days: Number(days) || 0,
                    scopes: purpose === "mcp" ? groups : null,
                  },
                  {
                    onSuccess: (result) => {
                      setIssued(result.token);
                      setName("");
                      setPurpose("all");
                      setGroups([...PAT_DEFAULT_GROUPS]);
                      toast.success(translate("host:m_b2df6df108c0", { v0: result.record.name }));
                    },
                    onError: failed,
                  },
                );
              }}
            >
              <Field className="w-full">
                <FieldLabel>{translate("host:m_05b36669c4ad")}</FieldLabel>
                <RadioGroup
                  value={purpose}
                  onValueChange={(value) => setPurpose(value === "mcp" ? "mcp" : "all")}
                  className="gap-2"
                  data-slot="token-purpose"
                >
                  <Label className="flex items-start gap-2 font-normal">
                    <RadioGroupItem value="all" className="mt-0.5" />
                    <span>
                      <span className="text-sm font-medium">
                        {translate("host:m_88ef61e5210e")}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {translate("host:m_7d59a6c26f4a")}
                      </span>
                    </span>
                  </Label>
                  <Label className="flex items-start gap-2 font-normal">
                    <RadioGroupItem value="mcp" className="mt-0.5" />
                    <span>
                      <span className="text-sm font-medium">
                        {translate("host:m_7011bd0b68c2")}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {translate("host:m_e22b95bbe424")} {translate("host:m_3bdb89672d1d")}
                      </span>
                    </span>
                  </Label>
                </RadioGroup>
                {purpose === "mcp" && (
                  <ul className="space-y-1.5 pt-1 pl-6 text-sm" data-slot="token-scopes-pick">
                    {SCOPE_GROUPS.map((scope) => {
                      const on = groups.includes(scope);

                      const last = on && groups.length === 1;
                      return (
                        <li key={scope}>
                          <label className="flex cursor-pointer gap-2">
                            <Checkbox
                              className="mt-0.5"
                              data-scope={scope}
                              checked={on}
                              disabled={last}
                              onCheckedChange={(value) =>
                                setGroups((prev) =>
                                  value === true
                                    ? SCOPE_GROUPS.filter((g) => g === scope || prev.includes(g))
                                    : prev.filter((g) => g !== scope),
                                )
                              }
                            />
                            <span>{scopeText(scope)}</span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Field>
              <Field className="min-w-48 flex-1">
                <FieldLabel htmlFor="t-name">
                  {" "}
                  {translate("host:m_6773310492a9")} <span className="text-destructive">*</span>
                </FieldLabel>
                <Input
                  id="t-name"
                  required
                  className={REQUIRED_RING}
                  placeholder={translate("host:m_e6a95cb67b5a")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <FieldDescription> {translate("host:m_cf950fd2576e")} </FieldDescription>
              </Field>
              <Field className="w-32">
                <FieldLabel htmlFor="t-days">{translate("host:m_834dab8a179f")}</FieldLabel>
                <Input
                  id="t-days"
                  className="figure"
                  inputMode="numeric"
                  value={days}
                  onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))}
                />
                <FieldDescription>{translate("host:m_75d0d444b258")}</FieldDescription>
              </Field>
              <Button
                type="submit"
                disabled={tokens.create.isPending || (purpose === "mcp" && groups.length === 0)}
              >
                {tokens.create.isPending ? <Spinner /> : <Plus />}{" "}
                {translate("host:m_50ef2f4cf6a4")}{" "}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
