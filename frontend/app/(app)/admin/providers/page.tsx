"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { translateHostText } from "@/i18n/host-text";

import { useState } from "react";
import { BookOpen, KeyRound, Pencil, PlugZap } from "lucide-react";
import { Copy, Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { IdentityKeys } from "@/components/settings/identity-keys";
import { SessionPolicyCard } from "@/components/settings/session-policy-card";
import { SignupPolicyCard } from "@/components/settings/signup-policy-card";
import { SsoPending } from "@/components/settings/sso-pending";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChevronRight } from "lucide-react";
import { ApiError } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import type {
  OidcPreset,
  OidcProbe,
  OidcProviderOut,
  OidcProviderUpsert,
} from "@/lib/contracts.gen";
import { useIdentityKeys } from "@/lib/identity-key-hooks";
import { useFeature } from "@/lib/license";
import {
  useCheckOidcProvider,
  useDeleteOidcProvider,
  useOidcPresets,
  useOidcProviders,
  useSaveOidcProvider,
} from "@/lib/hooks";


function Req() {
  const { locale: uiLocale } = useLocale();

  return (
    <span className="text-destructive" aria-hidden>
      *
    </span>
  );
}

const REQUIRED_RING =
  "user-invalid:border-destructive user-invalid:ring-destructive/20 user-invalid:ring-3 " +
  "user-invalid:focus-visible:border-destructive";







const CLAIMS: [key: string, label: string, fallback: string, hint: string][] = [
  ["subject", "唯一标识", "sub", "认人靠它。它和 issuer 一起构成账号主键，换了就是换了个人"],
  ["email", "邮箱", "email", ""],
  ["email_verified", "邮箱已验证", "email_verified", "缺省视为未验证——宁可不归并，也不能误归并"],
  ["name", "显示名", "name", ""],
];

type Draft = {

  kind: string;
  id: string;
  display_name: string;
  issuer: string;
  client_id: string;
  client_secret: string;
  scopes: string;
  claim_map: Record<string, string>;
  enabled: boolean;
  tenant_id: string;

  auto_provision: boolean;

  protocol: "oidc" | "oauth2";
  endpoints: Record<string, string>;

  match: Record<string, string>;

  match_linked: boolean;

  open_signup: boolean;
  isNew: boolean;
};


const ENDPOINTS: [key: string, label: string][] = [
  ["authorization_endpoint", "授权地址"],
  ["token_endpoint", "令牌地址"],
  ["userinfo_endpoint", "用户信息地址"],
];

const BLANK: Draft = {
  kind: "generic",
  id: "",
  display_name: "",
  issuer: "",
  client_id: "",
  client_secret: "",
  scopes: "openid email profile",
  claim_map: {},
  enabled: true,
  tenant_id: "default",
  auto_provision: false,
  protocol: "oidc",
  endpoints: {},
  match: {},
  match_linked: false,
  open_signup: false,
  isNew: true,
};

const toDraft = (p: OidcProviderOut): Draft => ({
  kind: p.kind ?? "generic",
  id: p.id,
  display_name: p.display_name,
  issuer: p.issuer,
  client_id: p.client_id,

  client_secret: "",
  scopes: p.scopes,
  claim_map: { ...(p.claim_map ?? {}) },
  enabled: p.enabled,
  tenant_id: p.tenant_id ?? "default",
  auto_provision: p.auto_provision ?? false,
  protocol: p.protocol === "oauth2" ? "oauth2" : "oidc",
  endpoints: { ...(p.endpoints ?? {}) },
  match: { ...(p.match ?? {}) },
  match_linked: p.match_linked ?? false,
  open_signup: p.open_signup ?? false,
  isNew: false,
});














const allocateId = (kind: string, taken: string[]): string => {
  let candidate = kind;
  for (let n = 2; taken.includes(candidate); n += 1) candidate = `${kind}-${n}`;
  return candidate;
};

const fromPreset = (preset: OidcPreset, taken: string[]): Draft => ({
  ...BLANK,
  kind: preset.kind,
  id: allocateId(preset.kind, taken),
  display_name: preset.label,
  issuer: preset.issuer_template ?? "",
  scopes: preset.scopes ?? BLANK.scopes,
  claim_map: { ...(preset.claim_map ?? {}) },
  protocol: preset.protocol === "oauth2" ? "oauth2" : "oidc",
  endpoints: { ...(preset.endpoints ?? {}) },
  match: { ...(preset.match ?? {}) },
  match_linked: preset.match_linked ?? false,
});


const payloadOf = (editing: Draft, preset?: OidcPreset): OidcProviderUpsert => ({
  id: editing.id.trim(),
  display_name: editing.display_name || editing.id,
  issuer: editing.issuer.trim(),
  client_id: editing.client_id.trim(),

  client_secret: editing.client_secret || undefined,
  scopes: editing.scopes,
  claim_map: Object.fromEntries(Object.entries(editing.claim_map).filter(([, v]) => v.trim())),
  enabled: editing.enabled,

  tenant_id: editing.tenant_id.trim() || undefined,
  auto_provision: editing.auto_provision,
  protocol: editing.protocol,
  endpoints:
    editing.protocol === "oauth2"
      ? Object.fromEntries(
          Object.entries(editing.endpoints)
            .map(([k, v]): [string, string] => [k, v.trim()])
            .filter(([, v]) => v),
        )
      : {},
  match:
    editing.match.target && editing.match.claim?.trim()
      ? { claim: editing.match.claim.trim(), target: editing.match.target }
      : ({} as Record<string, string>),
  match_linked: editing.match_linked && linkedEligible(editing, preset),
  open_signup: editing.open_signup,
});


const linkedEligible = (editing: Draft, kind?: OidcPreset): boolean =>
  Boolean(
    editing.protocol === "oauth2" &&
    kind?.tenant_claim &&
    kind?.trusted_email_claim &&
    editing.endpoints.tenant_key?.trim() &&
    editing.match.target === "email" &&
    editing.match.claim?.trim() === kind.trusted_email_claim,
  );


const callbackUrl = (id: string) =>
  typeof window === "undefined"
    ? ""
    : `${window.location.origin}/api/v1/auth/callback/${id ? encodeURIComponent(id) : translate("host:m_f53dc844fab5")}`;

export default function ProvidersPage() {
  const { locale: uiLocale } = useLocale();

  const { data, isLoading } = useOidcProviders();
  const presets = useOidcPresets().data ?? [];
  const save = useSaveOidcProvider();
  const check = useCheckOidcProvider();
  const remove = useDeleteOidcProvider();
  const [probe, setProbe] = useState<OidcProbe | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null);

  const multiTenant = useFeature("multi_tenant");


  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const preset = presets.find((p) => p.kind === editing?.kind);

  const savedTenant = data?.find((p) => p.id === editing?.id)?.tenant_id ?? "default";

  const submit = async () => {
    if (!editing) return;
    const payload = { ...payloadOf(editing, preset), display_name: editing.display_name };

    if (!editing.isNew && payload.tenant_id && payload.tenant_id !== savedTenant) {
      const ok = await confirmDialog({
        title: translate("host:m_7e36c8d6914d", { v0: savedTenant, v1: payload.tenant_id }),
        description: translate("host:m_edb370da6859", { v0: payload.tenant_id }),
        confirmLabel: translate("host:m_b9217ba7205d"),
        cancelLabel: translate("host:m_2cd0f3be8738"),
        destructive: true,
      });
      if (!ok) return;
    }
    save.mutate(payload, {
      onSuccess: () => {
        const wasNew = editing.isNew;
        setEditing(null);
        toast.success(
          wasNew ? translate("host:m_fdf9f9c6c353") : translate("host:m_1bd91a7d0c53"),
          {
            description: wasNew ? translate("host:m_8e9c9fefadb9") : undefined,
          },
        );
      },
      onError: (error) =>
        toast.error(translate("host:m_6309a3bb5ba4"), {
          description: error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
        }),
    });
  };

  const list = data ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_80527b7d0f96")}
        description={translate("host:m_0fbef0ad6626")}
        actions={
          <Button size="sm" onClick={() => setPicking(true)}>
            <Plus /> {translate("host:m_4a06fabf1fdc")}{" "}
          </Button>
        }
      />

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRound />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_8b0435bfd108")}</EmptyTitle>
                <EmptyDescription> {translate("host:m_f3cc1389def2")} </EmptyDescription>
              </EmptyHeader>
              <Button variant="outline" size="sm" onClick={() => setPicking(true)}>
                <Plus /> {translate("host:m_4a06fabf1fdc")}{" "}
              </Button>
            </Empty>
          ) : (
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{translate("host:m_4587cc06a981")}</TableHead>
                    <TableHead>{translate("host:m_7f18d0ef898a")}</TableHead>
                    <TableHead>{translate("host:m_301c9461c1d0")}</TableHead>
                    <TableHead>Issuer</TableHead>
                    <TableHead>Client ID</TableHead>
                    <TableHead>Scopes</TableHead>
                    <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                    <TableHead className="w-24 text-right">
                      {translate("host:m_ed31fbb483ee")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((provider) => (
                    <TableRow key={provider.id}>
                      <TableCell className="font-medium">{provider.display_name}</TableCell>
                      <TableCell>


                        <Badge variant="outline" className="rounded-sm text-[10px] font-normal">
                          {presets.find((p) => p.kind === provider.kind)?.label ??
                            translate("host:m_988f06e8e6b8")}
                        </Badge>
                      </TableCell>
                      <TableCell className="figure text-muted-foreground text-xs">
                        {provider.id}
                      </TableCell>
                      <TableCell className="figure max-w-xs truncate text-xs">
                        {provider.issuer}
                      </TableCell>
                      <TableCell className="figure max-w-[16rem] truncate text-xs">
                        {provider.client_id}
                      </TableCell>
                      <TableCell className="figure text-xs">{provider.scopes || "—"}</TableCell>
                      <TableCell>
                        <Badge
                          variant={provider.enabled ? "secondary" : "outline"}
                          className="rounded-sm font-normal"
                        >
                          {provider.enabled
                            ? translate("host:m_dfb802238b38")
                            : translate("host:m_a8c3698b5b8c")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={translate("host:m_051836569928")}
                          onClick={() => {
                            setProbe(null);
                            setEditing(toDraft(provider));
                          }}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-destructive size-8"
                          aria-label={translate("host:m_2f9daa828907")}
                          onClick={() => setConfirming(provider.id)}
                        >
                          <Trash2 />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          )}
        </CardContent>
      </Card>


      <SessionPolicyCard />


      <SignupPolicyCard />



      {isLoading ? null : <IdentityKeys providers={list} />}



      {list.some((p) => p.match?.target) ? <SsoPending /> : null}

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{translate("host:m_8ee32892414d")}</DialogTitle>
            <DialogDescription> {translate("host:m_4bd29b909703")} </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {presets.map((item) => (
              <button
                key={item.kind}
                type="button"
                className="hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-ring/50 rounded-lg border px-3 py-2.5 text-left outline-none focus-visible:ring-3"
                onClick={() => {
                  setProbe(null);
                  setEditing(
                    fromPreset(
                      item,
                      list.map((p) => p.id),
                    ),
                  );
                  setPicking(false);
                }}
              >
                <p className="text-sm font-medium">
                  {localizedRecordField(item, "label", uiLocale)}
                </p>
                <p className="text-muted-foreground figure mt-0.5 text-xs">
                  {item.issuer_template || item.issuer_hint}
                </p>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing?.isNew
                ? translate("host:m_6bc3cbfb542c", {
                    v0: preset?.label ?? translate("host:m_988f06e8e6b8"),
                  })
                : editing?.display_name}
            </DialogTitle>
            <DialogDescription>
              {editing?.isNew ? null : (
                <span>{preset?.label ?? translate("host:m_988f06e8e6b8")} · </span>
              )}{" "}
              {translate("host:m_bc2a46b24108")}{" "}
            </DialogDescription>
          </DialogHeader>
          {editing ? (
            <form
              id="provider-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <FieldGroup>


                {preset?.note ? (
                  <Alert>
                    <AlertTitle>
                      {localizedRecordField(preset, "label", uiLocale)}{" "}
                      {translate("host:m_6f3b868294e3")}
                    </AlertTitle>
                    <AlertDescription>{preset.note}</AlertDescription>
                  </Alert>
                ) : null}
                {preset?.permissions?.length ? (
                  <p className="text-muted-foreground text-xs">
                    {translate("host:m_6c47a88216bd")}
                    {preset.permissions.map((name) => (
                      <code key={name} className="figure bg-muted mx-1 rounded px-1">
                        {name}
                      </code>
                    ))}
                  </p>
                ) : null}
                {preset?.docs_url ? (
                  <a
                    className="text-muted-foreground hover:text-foreground flex w-fit items-center gap-1.5 text-xs underline-offset-2 hover:underline"
                    href={preset.docs_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <BookOpen className="size-3.5" />
                    {translate("host:m_99ae21ea6c39")}{" "}
                    {localizedRecordField(preset, "label", uiLocale)}{" "}
                    {translate("host:m_1d42c8beef4c")}{" "}
                  </a>
                ) : null}



                <Field>
                  <FieldLabel htmlFor="p-name">
                    {" "}
                    {translate("host:m_4587cc06a981")} <Req />
                  </FieldLabel>
                  <Input
                    id="p-name"
                    required
                    className={REQUIRED_RING}
                    placeholder={translate("host:m_81b7c1363831")}
                    value={editing.display_name}
                    onChange={(e) => setEditing({ ...editing, display_name: e.target.value })}
                  />
                  <FieldDescription>
                    {" "}
                    {translate("host:m_e611db21ec9d")} <span className="figure">{editing.id}</span>{" "}
                    {translate("host:m_519778bd2533")}{" "}
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="p-issuer">
                    {" "}
                    {translate("host:m_661ea8e20628")} <Req />
                  </FieldLabel>
                  <Input
                    id="p-issuer"
                    required
                    className={`figure ${REQUIRED_RING}`}
                    placeholder={preset?.issuer_template || "https://idp.example.com"}
                    value={editing.issuer}
                    onChange={(e) => setEditing({ ...editing, issuer: e.target.value })}
                  />
                  <FieldDescription>
                    {preset?.issuer_hint || translate("host:m_98e71683370d")}
                  </FieldDescription>
                </Field>


                {editing.protocol === "oauth2"
                  ? ENDPOINTS.map(([key, label]) => (
                      <Field key={key}>
                        <FieldLabel htmlFor={`p-ep-${key}`}>
                          {translateHostText(label)} <Req />
                        </FieldLabel>
                        <Input
                          id={`p-ep-${key}`}
                          required
                          className={`figure ${REQUIRED_RING}`}
                          placeholder="https://"
                          value={editing.endpoints[key] ?? ""}
                          onChange={(e) =>
                            setEditing({
                              ...editing,
                              endpoints: { ...editing.endpoints, [key]: e.target.value },
                            })
                          }
                        />
                      </Field>
                    ))
                  : null}

                {editing.protocol === "oauth2" && preset?.tenant_claim ? (
                  <Field>
                    <FieldLabel htmlFor="p-tenant-key">
                      {translate("host:m_9972fe64bd17")}{" "}
                      <span className="figure">({preset.tenant_claim})</span> <Req />
                    </FieldLabel>
                    <Input
                      id="p-tenant-key"
                      required
                      className={`figure ${REQUIRED_RING}`}
                      value={editing.endpoints.tenant_key ?? ""}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          endpoints: { ...editing.endpoints, tenant_key: e.target.value },
                        })
                      }
                    />
                    <FieldDescription>{translate("host:m_107dcae8468f")}</FieldDescription>
                  </Field>
                ) : null}

                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="p-client">
                      Client ID <Req />
                    </FieldLabel>
                    <Input
                      id="p-client"
                      required
                      className={`figure ${REQUIRED_RING}`}
                      value={editing.client_id}
                      onChange={(e) => setEditing({ ...editing, client_id: e.target.value })}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="p-secret">
                      Client Secret {editing.isNew ? <Req /> : null}
                    </FieldLabel>
                    <Input
                      id="p-secret"
                      type="password"
                      required={editing.isNew}
                      className={editing.isNew ? REQUIRED_RING : ""}
                      placeholder={editing.isNew ? "" : translate("host:m_de6127f093ad")}
                      value={editing.client_secret}
                      onChange={(e) => setEditing({ ...editing, client_secret: e.target.value })}
                    />
                    <FieldDescription>


                      {editing.isNew
                        ? translate("host:m_e126c2d2b335")
                        : translate("host:m_c9efa545c0e3")}
                    </FieldDescription>
                  </Field>
                </div>



                <Field>
                  <FieldLabel>{translate("host:m_d1d8b7dace0a")}</FieldLabel>
                  <div className="flex gap-1.5">
                    <Input readOnly className="figure text-xs" value={callbackUrl(editing.id)} />
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label={translate("host:m_1d9d7da8233f")}
                      onClick={() => {
                        void navigator.clipboard?.writeText(callbackUrl(editing.id));
                        toast.success(translate("host:m_8f6f8d979c98"));
                      }}
                    >
                      <Copy />
                    </Button>
                  </div>
                  <FieldDescription> {translate("host:m_febeaf8e680f")} </FieldDescription>
                </Field>

                <Field orientation="horizontal">
                  <FieldLabel htmlFor="p-enabled">{translate("host:m_61974c64c255")}</FieldLabel>
                  <Switch
                    id="p-enabled"
                    checked={editing.enabled}
                    onCheckedChange={(v) => setEditing({ ...editing, enabled: v })}
                  />
                </Field>


                <Field orientation="horizontal">
                  <div className="grid gap-1">
                    <FieldLabel htmlFor="p-auto">{translate("host:m_8201ce368430")}</FieldLabel>
                    <FieldDescription>{translate("host:m_20ab4553d517")}</FieldDescription>
                  </div>
                  <Switch
                    id="p-auto"
                    checked={editing.auto_provision}
                    onCheckedChange={(v) => setEditing({ ...editing, auto_provision: v })}
                  />
                </Field>

                <Field orientation="horizontal">
                  <div className="grid gap-1">
                    <FieldLabel htmlFor="p-signup">{translate("host:m_b343df83bfbb")}</FieldLabel>
                    <FieldDescription>{translate("host:m_75f7ea28e516")}</FieldDescription>
                  </div>
                  <Switch
                    id="p-signup"
                    checked={editing.open_signup}
                    onCheckedChange={(v) => setEditing({ ...editing, open_signup: v })}
                  />
                </Field>

                <MatchField
                  value={editing.match}
                  trustedClaim={
                    editing.protocol === "oauth2" ? (preset?.trusted_email_claim ?? "") : ""
                  }
                  tenantId={editing.tenant_id.trim() || savedTenant}
                  onChange={(match) => setEditing({ ...editing, match })}
                />

                {preset?.trusted_email_claim ? (
                  <Field orientation="horizontal">
                    <div className="grid gap-1">
                      <FieldLabel htmlFor="p-linked">{translate("host:m_4a8e3e72f2ae")}</FieldLabel>
                      <FieldDescription>
                        {linkedEligible(editing, preset)
                          ? translate("host:m_7bf6b29064ed")
                          : translate("host:m_b71c2d1cb700")}
                      </FieldDescription>
                    </div>
                    <Switch
                      id="p-linked"
                      disabled={!linkedEligible(editing, preset)}
                      checked={editing.match_linked && linkedEligible(editing, preset)}
                      onCheckedChange={(v) => setEditing({ ...editing, match_linked: v })}
                    />
                  </Field>
                ) : null}

                <Collapsible>
                  <CollapsibleTrigger className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs">
                    <ChevronRight className="size-3.5 transition-transform data-[state=open]:rotate-90" />{" "}
                    {translate("host:m_b4fbb1b84bc2")}{" "}
                  </CollapsibleTrigger>
                  <CollapsibleContent className="space-y-3 pt-3">
                    <Field>
                      <FieldLabel htmlFor="p-scopes">Scopes</FieldLabel>
                      <Input
                        id="p-scopes"
                        className="figure"
                        placeholder="openid email profile"
                        value={editing.scopes}
                        onChange={(e) => setEditing({ ...editing, scopes: e.target.value })}
                      />
                      <FieldDescription>{translate("host:m_ad05a5e3e57a")}</FieldDescription>
                    </Field>
                    {editing.protocol === "oauth2" ? (
                      <div className="grid grid-cols-2 gap-3">
                        <Field>
                          <FieldLabel htmlFor="p-ep-root">
                            {translate("host:m_2057682d83a6")}
                          </FieldLabel>
                          <Input
                            id="p-ep-root"
                            className="figure"
                            placeholder={translate("host:m_4522f8325fde")}
                            value={editing.endpoints.userinfo_root ?? ""}
                            onChange={(e) =>
                              setEditing({
                                ...editing,
                                endpoints: { ...editing.endpoints, userinfo_root: e.target.value },
                              })
                            }
                          />
                          <FieldDescription>{translate("host:m_9aef14183aef")}</FieldDescription>
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="p-ep-body">
                            {translate("host:m_88867a361090")}
                          </FieldLabel>
                          <Select
                            value={editing.endpoints.token_body || "form"}
                            onValueChange={(v) =>
                              setEditing({
                                ...editing,
                                endpoints: { ...editing.endpoints, token_body: v },
                              })
                            }
                          >
                            <SelectTrigger id="p-ep-body" className="w-full">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="form">
                                {translate("host:m_a1eb6dc9f13e")}
                              </SelectItem>
                              <SelectItem value="json">
                                {translate("host:m_11ac7ba7f312")}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                      </div>
                    ) : null}
                    {(multiTenant || savedTenant !== "default") && (
                      <Field>
                        <FieldLabel htmlFor="p-tenant">
                          {translate("host:m_7028f43765f7")}
                        </FieldLabel>
                        <Input
                          id="p-tenant"
                          className="figure"
                          placeholder={savedTenant}
                          value={editing.tenant_id}
                          onChange={(e) => setEditing({ ...editing, tenant_id: e.target.value })}
                        />
                        <FieldDescription> {translate("host:m_765cbf81b92f")} </FieldDescription>
                      </Field>
                    )}
                    <FieldDescription> {translate("host:m_d4be22f212ec")} </FieldDescription>
                    {CLAIMS.map(([key, label, fallback, hint]) => (
                      <Field key={key}>
                        <FieldLabel htmlFor={`p-claim-${key}`}>
                          {translateHostText(label)}
                        </FieldLabel>
                        <Input
                          id={`p-claim-${key}`}
                          className="figure"
                          placeholder={fallback}
                          value={editing.claim_map[key] ?? ""}
                          onChange={(e) =>
                            setEditing({
                              ...editing,
                              claim_map: { ...editing.claim_map, [key]: e.target.value },
                            })
                          }
                        />
                        {hint ? (
                          <FieldDescription>{translateHostText(hint)}</FieldDescription>
                        ) : null}
                      </Field>
                    ))}
                  </CollapsibleContent>
                </Collapsible>



                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={check.isPending || !editing.issuer.trim()}
                    onClick={() => {
                      setProbe(null);
                      check.mutate(payloadOf(editing, preset), {
                        onSuccess: setProbe,
                        onError: (error) =>
                          setProbe({
                            ok: false,
                            message:
                              error instanceof ApiError
                                ? error.message
                                : translate("host:m_4af4331eb2a6"),
                          }),
                      });
                    }}
                  >
                    {check.isPending ? <Spinner /> : <PlugZap />}{" "}
                    {translate("host:m_6aa8f49cc992")}{" "}
                  </Button>
                  {probe ? (
                    <span
                      className={probe.ok ? "text-success text-xs" : "text-destructive text-xs"}
                    >
                      {probe.message}
                      {probe.elapsed_ms ? ` · ${probe.elapsed_ms} ms` : ""}
                    </span>
                  ) : (
                    <span className="text-muted-foreground text-xs">
                      {" "}
                      {translate("host:m_cc1c1495979d")}{" "}
                    </span>
                  )}


                  {probe?.credentials_ok !== null && probe?.credentials_message ? (
                    <span
                      className={
                        probe.credentials_ok
                          ? "text-muted-foreground w-full text-xs"
                          : "text-destructive w-full text-xs"
                      }
                    >
                      {probe.credentials_message}
                    </span>
                  ) : null}
                  {probe?.authorization_endpoint ? (
                    <p className="figure text-muted-foreground w-full text-[11px] break-all">
                      {" "}
                      {translate("host:m_3df2da240836")} {probe.authorization_endpoint}
                    </p>
                  ) : null}
                </div>
              </FieldGroup>
            </form>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button type="submit" form="provider-form" disabled={save.isPending}>
              {save.isPending ? <Spinner /> : null} {translate("host:m_a3030bf8f16d")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirming !== null} onOpenChange={(v) => !v && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {translate("host:m_6af269e1c60b")}
              {confirming}」？
            </AlertDialogTitle>
            <AlertDialogDescription>
              {" "}
              {translate("host:m_8c790713965f")}
              <strong>{translate("host:m_b3892b230345")}</strong>
              {translate("host:m_ec4f0680d747")}{" "}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                confirming &&
                remove.mutate(confirming, {
                  onSuccess: () => {
                    setConfirming(null);
                    toast.success(translate("host:m_077a6d37719a"));
                  },
                  onError: (error) =>
                    toast.error(translate("host:m_c228558cf257"), {
                      description:
                        error instanceof ApiError
                          ? error.message
                          : translate("host:m_4af4331eb2a6"),
                    }),
                })
              }
            >
              {" "}
              {translate("host:m_2f9daa828907")}{" "}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}





function MatchField({
  value,
  tenantId,
  trustedClaim,
  onChange,
}: {
  value: Record<string, string>;
  tenantId: string;

  trustedClaim: string;
  onChange: (match: Record<string, string>) => void;
}) {
  const keys = useIdentityKeys(tenantId).data ?? [];
  const target = value.target || "off";

  const risky = target !== "off" && (!trustedClaim || (value.claim ?? "") !== trustedClaim);
  return (
    <Field>
      <FieldLabel htmlFor="p-match-target">{translate("host:m_d4ba2f4d5e57")}</FieldLabel>
      <div className="grid grid-cols-2 gap-3">
        <Select
          value={target}
          onValueChange={(v) =>
            onChange(v === "off" ? {} : { claim: value.claim || "email", target: v })
          }
        >
          <SelectTrigger id="p-match-target" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="off">{translate("host:m_0d167a60eef7")}</SelectItem>
            <SelectItem value="email">{translate("host:m_7a514ebeaf46")}</SelectItem>
            {keys.map((key) => (
              <SelectItem key={key.id} value={`key:${key.id}`}>
                {translate("host:m_078b729d91f9", { v0: key.name })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label={translate("host:m_5c84b1077e8f")}
          className="figure"
          disabled={target === "off"}
          placeholder="enterprise_email"
          value={target === "off" ? "" : (value.claim ?? "")}
          onChange={(e) => onChange({ ...value, claim: e.target.value })}
        />
      </div>
      {risky ? (
        <Alert variant="destructive">
          <AlertDescription>{translate("host:m_35650dea00a8")}</AlertDescription>
        </Alert>
      ) : null}
      <FieldDescription>{translate("host:m_ca4f440961aa")}</FieldDescription>
    </Field>
  );
}
