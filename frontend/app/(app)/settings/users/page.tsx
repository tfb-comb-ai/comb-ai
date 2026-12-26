"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Fingerprint,
  KeyRound,
  Link2Off,
  Pencil,
  ShieldCheck,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";
import { Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ProviderIcon } from "@/components/provider-icon";
import { UserKeysDialog } from "@/components/settings/user-keys-dialog";
import { UserPicker } from "@/components/user-picker";
import { api, ApiError } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import { ee } from "@/lib/ee";
import type { UserSummary } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { resetOpensPasswordLogin } from "@/lib/password-entry";
import {
  useCreateUser,
  useIdentities,
  usePatchUser,
  USER_SEARCH_KEY,
  searchUsers,
  useSetManager,
  useSetPassword,
  useTokens,
  useUsers,
} from "@/lib/user-hooks";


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

type Draft = {
  id: string | null;
  code: string;
  email: string;
  display_name: string;
  role: "admin" | "viewer";
  enabled: boolean;
  remark: string;
  password: string;

  manager: { id: string; name: string; follow: boolean };
};

const BLANK: Draft = {
  id: null,
  code: "",
  email: "",
  display_name: "",
  role: "viewer",
  enabled: true,
  remark: "",
  password: "",
  manager: { id: "", name: "", follow: false },
};

const toDraft = (u: UserSummary): Draft => ({
  id: u.id,
  code: u.code,
  email: u.email ?? "",
  display_name: u.display_name ?? "",
  role: u.role,
  enabled: u.enabled,
  remark: u.remark ?? "",
  password: "",
  manager: { id: u.manager_id ?? "", name: u.manager_name ?? "", follow: false },
});

export default function UsersPage() {
  return (
    <Suspense>
      <UsersPageInner />
    </Suspense>
  );
}

function UsersPageInner() {
  const { locale: uiLocale } = useLocale();

  const [keyword, setKeyword] = useState(useSearchParams().get("q") ?? "");
  const users = useUsers(keyword);
  const create = useCreateUser();
  const patch = usePatchUser();
  const setManager = useSetManager();
  const setPassword = useSetPassword();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [resetting, setResetting] = useState<UserSummary | null>(null);
  const [inspecting, setInspecting] = useState<UserSummary | null>(null);

  const [keying, setKeying] = useState<UserSummary | null>(null);
  const [password, setLocalPassword] = useState("");

  const failed = (error: unknown) =>
    toast.error(translate("host:m_02ebb198a17f"), {
      description: error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
    });


  const liftSignup = async (u: UserSummary) => {
    const ok = await confirmDialog({
      title: translate("host:m_5adaec8620ac", { v0: u.display_name || u.code }),
      description: translate("host:m_35d3048fb5d1"),
      confirmLabel: translate("host:m_7505ad5de823"),
    });
    if (!ok) return;
    try {
      await api.post(`/users/${encodeURIComponent(u.id)}/lift-signup`);
      toast.success(translate("host:m_1f553e952d08"));
      void users.refetch();
    } catch (error) {
      failed(error);
    }
  };

  const submit = () => {
    if (!editing) return;
    if (editing.id === null) {
      create.mutate(
        {
          code: editing.code,
          email: editing.email,
          display_name: editing.display_name,
          role: editing.role,
          remark: editing.remark,
          password: editing.password,
        },
        {
          onSuccess: () => {
            setEditing(null);
            toast.success(translate("host:m_2052dbcb7a23", { v0: editing.code }), {
              description: translate("host:m_4e42efeba582"),
            });
          },
          onError: failed,
        },
      );
      return;
    }
    const id = editing.id;
    const before = list.find((u) => u.id === id);
    const manager = editing.manager;
    const managerChanged = manager.follow || manager.id !== (before?.manager_id ?? "");
    patch.mutate(
      {
        id,
        patch: {
          code: editing.code,
          email: editing.email,
          display_name: editing.display_name,
          role: editing.role,
          enabled: editing.enabled,
          remark: editing.remark,
        },
      },
      {
        onSuccess: async () => {
          if (managerChanged) {
            try {
              await setManager.mutateAsync({
                id,
                managerId: manager.follow || !manager.id ? null : manager.id,
              });
            } catch (error) {
              failed(error);
              return;
            }
          }
          setEditing(null);
          toast.success(translate("host:m_1bd91a7d0c53"), {
            description: translate("host:m_61b3aa31447a"),
          });
        },
        onError: failed,
      },
    );
  };

  const list = users.data ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_0d0e1a86b3aa")}
        description={translate("host:m_6650d35244df")}
        actions={
          <div className="flex gap-2">
            {ee.directorySync && (
              <ee.directorySync.UserActions onChanged={() => void users.refetch()} />
            )}
            <Button size="sm" onClick={() => setEditing({ ...BLANK })}>
              <UserPlus /> {translate("host:m_3ae9a33489d7")}{" "}
            </Button>
          </div>
        }
      />

      {ee.directorySync && <ee.directorySync.UserSettings />}

      <Input
        className="max-w-72"
        placeholder={translate("host:m_347d60a1bbd9")}
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
      />

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {users.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Users />
                </EmptyMedia>
                <EmptyTitle>
                  {keyword ? translate("host:m_656a2b2ccb64") : translate("host:m_226efdb01d04")}
                </EmptyTitle>
                <EmptyDescription>
                  {keyword ? translate("host:m_018f0b4a413c") : translate("host:m_d57c3dd17198")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{translate("host:m_23e44edc413e")}</TableHead>
                  <TableHead>{translate("host:m_05212886f41e")}</TableHead>
                  <TableHead>{translate("host:m_c47b54e84e79")}</TableHead>
                  <TableHead>{translate("host:m_80527b7d0f96")}</TableHead>
                  <TableHead>{translate("host:m_abd3a20e9adc")}</TableHead>
                  <TableHead className="w-40 text-right">
                    {translate("host:m_ed31fbb483ee")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((u) => (
                  <TableRow key={u.id} className={u.enabled ? "" : "opacity-55"}>
                    <TableCell>
                      <div className="figure text-sm font-medium">{u.code}</div>
                      {u.remark ? (
                        <div
                          className="text-muted-foreground max-w-72 truncate text-xs"
                          title={u.remark}
                        >
                          {u.remark}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <div className="text-sm">{u.display_name || "—"}</div>
                      <div className="text-muted-foreground figure text-xs">{u.email || "—"}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={u.role === "admin" ? "default" : "secondary"}
                          className="rounded-sm text-[10px]"
                        >
                          {u.role === "admin"
                            ? translate("host:m_e19796712f1c")
                            : translate("host:m_392a69fb2ef7")}
                        </Badge>
                        {u.enabled ? null : (
                          <Badge variant="outline" className="rounded-sm text-[10px]">
                            {" "}
                            {translate("host:m_a8c3698b5b8c")}{" "}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">


                      <div className="flex flex-wrap items-center gap-1">
                        {(u.identities ?? []).map((identity) => (
                          <Badge
                            key={identity.id}
                            variant="outline"
                            className="gap-1 rounded-sm text-[10px]"
                            title={`${identity.issuer} · ${identity.subject}`}
                          >
                            <ProviderIcon icon={identity.icon} className="size-3" />
                            {identity.provider_label || identity.provider_id}
                          </Badge>
                        ))}

                        {u.source_label ? (
                          <Badge
                            variant="outline"
                            className="rounded-sm text-[10px]"
                            title={u.source_provider_id}
                          >
                            {translate("host:m_b9df7d88a1c3", { v0: u.source_label })}
                          </Badge>
                        ) : null}
                        {u.has_password ? (
                          <Badge variant="outline" className="rounded-sm text-[10px]">
                            {" "}
                            {translate("host:m_f265a7b34089")}{" "}
                          </Badge>
                        ) : null}
                        {u.token_count ? (
                          <Badge variant="outline" className="rounded-sm text-[10px]">
                            {u.token_count} {translate("host:m_f27513becf0d")}{" "}
                          </Badge>
                        ) : null}
                        {u.self_signup ? (
                          <Badge
                            variant="secondary"
                            className="rounded-sm text-[10px]"
                            data-user-self-signup
                          >
                            {translate("host:m_04f83ab519b2")}
                          </Badge>
                        ) : null}
                        {u.self_signup && u.tenant_id === "default" ? (
                          <Button
                            variant="link"
                            size="sm"
                            className="h-auto p-0 text-[11px]"
                            onClick={() => void liftSignup(u)}
                          >
                            {translate("host:m_7505ad5de823")}
                          </Button>
                        ) : null}
                        {!(u.identities ?? []).length && !u.has_password ? (
                          <span className="text-muted-foreground">
                            {translate("host:m_b02cdb166287")}
                          </span>
                        ) : null}
                      </div>

                      {u.directory_groups?.length ? (
                        <div
                          className="mt-1 flex flex-wrap items-center gap-1"
                          data-user-sso-groups
                          title={u.directory_groups.join("\n")}
                        >
                          <span className="text-muted-foreground">
                            {translate("host:m_42c889dbc636")}
                          </span>
                          {u.directory_groups.slice(0, 3).map((name) => (
                            <Badge
                              key={name}
                              variant="secondary"
                              className="rounded-sm text-[10px]"
                            >
                              {name}
                            </Badge>
                          ))}
                          {u.directory_groups.length > 3 && (
                            <span className="text-muted-foreground">
                              +{u.directory_groups.length - 3}
                            </span>
                          )}
                        </div>
                      ) : null}

                      {u.manager_id || u.manager_pending ? (
                        <div
                          className="text-muted-foreground mt-1 flex items-center gap-1"
                          data-user-manager
                        >
                          <span>{translate("host:m_c1da4ec617c9")}</span>
                          {u.manager_id ? (
                            <span className="text-foreground">
                              {u.manager_name || u.manager_id}
                            </span>
                          ) : (
                            <span>{translate("host:m_45c936598716")}</span>
                          )}
                          {u.manager_manual ? (
                            <Badge variant="outline" className="rounded-sm text-[10px]">
                              {translate("host:m_4b70dc2c1f80")}
                            </Badge>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {u.last_login_at ? formatInstant(u.last_login_at) : "—"}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={translate("host:m_9aedb7f29484")}
                        onClick={() => setInspecting(u)}
                      >
                        <Link2Off />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={translate("host:m_9eeca6e051d0")}
                        title={translate("host:m_9eeca6e051d0")}
                        onClick={() => setKeying(u)}
                      >
                        <Fingerprint />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={translate("host:m_f5256bbb9244")}
                        onClick={() => {
                          setResetting(u);
                          setLocalPassword("");
                        }}
                      >
                        <KeyRound />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={translate("host:m_051836569928")}
                        onClick={() => setEditing(toDraft(u))}
                      >
                        <Pencil />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing?.id === null ? translate("host:m_3ae9a33489d7") : editing?.code}
            </DialogTitle>
            <DialogDescription>
              {editing?.id === null
                ? translate("host:m_719c282ae37a")
                : translate("host:m_41daff5fd273")}
            </DialogDescription>
          </DialogHeader>
          {editing ? (
            <form
              id="user-form"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <FieldGroup>
                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="u-code">
                      {" "}
                      {translate("host:m_23e44edc413e")} <Req />
                    </FieldLabel>
                    <Input
                      id="u-code"
                      required
                      className={`figure ${REQUIRED_RING}`}
                      placeholder="zhang.san"
                      value={editing.code}
                      onChange={(e) => setEditing({ ...editing, code: e.target.value })}
                    />
                    <FieldDescription> {translate("host:m_82213b932423")} </FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="u-role">
                      {" "}
                      {translate("host:m_c47b54e84e79")} <Req />
                    </FieldLabel>
                    <Select
                      value={editing.role}
                      onValueChange={(v) => setEditing({ ...editing, role: v as Draft["role"] })}
                    >
                      <SelectTrigger id="u-role">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="viewer">{translate("host:m_392a69fb2ef7")}</SelectItem>
                        <SelectItem value="admin">{translate("host:m_e19796712f1c")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <FieldDescription> {translate("host:m_351a81d46cda")} </FieldDescription>
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="u-name">{translate("host:m_50b5b1d2abef")}</FieldLabel>
                    <Input
                      id="u-name"
                      placeholder={translate("host:m_1d841bc0ee98")}
                      value={editing.display_name}
                      onChange={(e) => setEditing({ ...editing, display_name: e.target.value })}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="u-email">{translate("host:m_73075237fd0f")}</FieldLabel>
                    <Input
                      id="u-email"
                      type="email"
                      className="figure"
                      placeholder="zhang.san@corp.com"
                      value={editing.email}
                      onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                    />
                    <FieldDescription>{translate("host:m_3f702ff18392")}</FieldDescription>
                  </Field>
                </div>

                {editing.id === null ? (
                  <Field>
                    <FieldLabel htmlFor="u-password">{translate("host:m_5208b1057d3f")}</FieldLabel>
                    <Input
                      id="u-password"
                      type="password"
                      minLength={8}
                      placeholder={translate("host:m_d482f263cd9b")}
                      value={editing.password}
                      onChange={(e) => setEditing({ ...editing, password: e.target.value })}
                    />
                  </Field>
                ) : (
                  <Field orientation="horizontal">
                    <FieldLabel htmlFor="u-enabled">{translate("host:m_f4f0ead1116b")}</FieldLabel>
                    <Switch
                      id="u-enabled"
                      checked={editing.enabled}
                      onCheckedChange={(v) => setEditing({ ...editing, enabled: v })}
                    />
                  </Field>
                )}

                {editing.id !== null ? (
                  <Field>
                    <FieldLabel htmlFor="u-manager">{translate("host:m_c1da4ec617c9")}</FieldLabel>
                    <div className="flex items-center gap-2">
                      <UserPicker
                        id="u-manager"
                        className="flex-1"
                        value={editing.manager.id}
                        search={searchUsers}
                        searchKey={USER_SEARCH_KEY}
                        exclude={[editing.id]}
                        known={
                          editing.manager.id
                            ? [{ user_id: editing.manager.id, display_name: editing.manager.name }]
                            : []
                        }
                        onChange={(id, person) =>
                          setEditing({
                            ...editing,
                            manager: { id, name: person?.display_name ?? "", follow: false },
                          })
                        }
                      />
                      {list.find((u) => u.id === editing.id)?.manager_manual &&
                      !editing.manager.follow ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-user-manager-follow
                          onClick={() =>
                            setEditing({
                              ...editing,
                              manager: { id: "", name: "", follow: true },
                            })
                          }
                        >
                          {translate("host:m_333d51600b41")}
                        </Button>
                      ) : null}
                    </div>
                    {ee.directorySync ? (
                      <FieldDescription>{translate("host:m_ae46db989f49")}</FieldDescription>
                    ) : null}
                  </Field>
                ) : null}

                <Field>
                  <FieldLabel htmlFor="u-remark">{translate("host:m_daede9881787")}</FieldLabel>
                  <Input
                    id="u-remark"
                    placeholder={translate("host:m_942abd1ccbf2")}
                    value={editing.remark}
                    onChange={(e) => setEditing({ ...editing, remark: e.target.value })}
                  />
                  <FieldDescription>{translate("host:m_b5618d9da71a")}</FieldDescription>
                </Field>
              </FieldGroup>
            </form>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button
              type="submit"
              form="user-form"
              disabled={create.isPending || patch.isPending || setManager.isPending}
            >
              {create.isPending || patch.isPending || setManager.isPending ? <Spinner /> : null}{" "}
              {translate("host:m_a3030bf8f16d")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AccessDialog user={inspecting} onOpenChange={(v) => !v && setInspecting(null)} />
      <UserKeysDialog user={keying} onOpenChange={(v) => !v && setKeying(null)} />

      <Dialog open={resetting !== null} onOpenChange={(v) => !v && setResetting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {translate("host:m_8892be97db47")}
              {resetting?.code}
              {translate("host:m_2ad71e13c1e2")}
            </DialogTitle>
            <DialogDescription> {translate("host:m_23d0d5195e88")} </DialogDescription>
          </DialogHeader>
          {resetOpensPasswordLogin(resetting) && (
            <Alert data-testid="reset-opens-password-login">
              <AlertDescription>{translate("host:m_8298b36d15a1")}</AlertDescription>
            </Alert>
          )}
          <form
            id="password-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!resetting) return;
              setPassword.mutate(
                { id: resetting.id, password },
                {
                  onSuccess: () => {
                    setResetting(null);
                    toast.success(translate("host:m_659b193b66bb"), {
                      description: translate("host:m_62e82f2a604b"),
                    });
                  },
                  onError: failed,
                },
              );
            }}
          >
            <Field>
              <FieldLabel htmlFor="u-newpass">
                {" "}
                {translate("host:m_31950a5dfc55")} <Req />
              </FieldLabel>
              <Input
                id="u-newpass"
                type="password"
                required
                minLength={8}
                className={REQUIRED_RING}
                placeholder={translate("host:m_d482f263cd9b")}
                value={password}
                onChange={(e) => setLocalPassword(e.target.value)}
              />
            </Field>
          </form>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setResetting(null)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button type="submit" form="password-form" disabled={setPassword.isPending}>
              {setPassword.isPending ? <Spinner /> : <ShieldCheck />}{" "}
              {translate("host:m_df3d58c7d84b")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}








function AccessDialog({
  user,
  onOpenChange,
}: {
  user: UserSummary | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const tokens = useTokens(user?.id ?? "me");
  const identities = useIdentities(user?.id ?? "me");
  return (
    <Dialog open={user !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            「{user?.code}
            {translate("host:m_3f4fb8db7518")}
          </DialogTitle>
          <DialogDescription> {translate("host:m_77817d6a9dad")} </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">{translate("host:m_79db53b22909")}</p>
          {(tokens.list.data ?? []).length === 0 ? (
            <FieldDescription>{translate("host:m_7cb5c6e7f4b8")}</FieldDescription>
          ) : (
            (tokens.list.data ?? []).map((item) => (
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
                    ) : null}
                  </p>
                  <p className="figure text-muted-foreground truncate text-xs">
                    {item.prefix}… ·{" "}
                    {item.last_used_at
                      ? translate("host:m_cd194f5a8d0f", { v0: formatInstant(item.last_used_at) })
                      : translate("host:m_2084c18ac3c1")}
                  </p>
                </div>
                {item.enabled ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={tokens.remove.isPending}
                    onClick={() =>
                      tokens.remove.mutate(item.id, {
                        onSuccess: () => toast.success(translate("host:m_fef96e34f77b")),
                        onError: () => toast.error(translate("host:m_6f530ef1c275")),
                      })
                    }
                  >
                    <Trash2 /> {translate("host:m_926a50b98ece")}{" "}
                  </Button>
                ) : null}
              </div>
            ))
          )}

          <p className="text-muted-foreground pt-2 text-xs">{translate("host:m_1926ee476ee8")}</p>
          {(user?.identities ?? []).length === 0 ? (
            <FieldDescription>{translate("host:m_83afeda5fc3e")}</FieldDescription>
          ) : (
            (user?.identities ?? []).map((item) => (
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
                      onSuccess: () => {
                        toast.success(translate("host:m_bd64add6e4c4"));
                        onOpenChange(false);
                      },
                      onError: (error) =>
                        toast.error(translate("host:m_61dbace46644"), {
                          description:
                            error instanceof ApiError
                              ? error.message
                              : translate("host:m_4af4331eb2a6"),
                        }),
                    })
                  }
                >
                  <Link2Off /> {translate("host:m_3ba0a291df80")}{" "}
                </Button>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
