"use client";
import { useNewCode } from "@/lib/new-code";
import { CodeValue } from "@/components/code-value";
import { UserRef } from "@/components/user-ref";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { KeyRound, Pencil, Share2 } from "lucide-react";
import { History, Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { CredentialVersionHistory } from "@/components/credentials/version-history";
import { PageHeader } from "@/components/page-header";
import { useSpace } from "@/components/space-provider";
import { SpaceOwnerSelect, SpaceScopeBadge } from "@/components/space-scope";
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
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/api";
import { formatInstant } from "@/lib/format";
import {
  useCredentials,
  useCredentialGrant,
  useDeleteCredential,
  useCreateCredential,
  useUpdateCredential,
} from "@/lib/hooks";
import { useSpaces } from "@/lib/space-hooks";

const KINDS: { value: string; label: string }[] = [
  {
    value: "token",
    get label() {
      return translate("host:m_036e2ecec023");
    },
  },
  {
    value: "password",
    get label() {
      return translate("host:m_7b72cfe8392d");
    },
  },
  {
    value: "access_key",
    get label() {
      return translate("host:m_5109e80de5ca");
    },
  },



  {
    value: "notify",
    get label() {
      return translate("host:m_4cfc2a36de5a");
    },
  },
  {
    value: "other",
    get label() {
      return translate("host:m_5e756f7184f3");
    },
  },
];

export default function CredentialsPage({
  scope,
  spaceId,
}: { scope?: "space" | "platform"; spaceId?: string } = {}) {
  const { locale: uiLocale } = useLocale();

  const { current } = useSpace();
  const defaultSpace =
    scope === "platform" ? null : scope === "space" ? (spaceId ?? null) : (current?.id ?? null);
  const credentials = useCredentials({ scope, spaceId });
  const create = useCreateCredential();
  const newCode = useNewCode("credential");
  const [creating, setCreating] = useState(false);
  const update = useUpdateCredential();
  const remove = useDeleteCredential();


  const [editing, setEditing] = useState<{
    id: string | null;
    code: string;
    isNew: boolean;
  } | null>(null);
  const [form, setForm] = useState({
    secret: "",
    name: "",
    description: "",
    kind: "token",
    reason: "",
    hosts: "",
  });

  const [ownerSpace, setOwnerSpace] = useState<string | null>(null);

  const [sharing, setSharing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ id: string; label: string } | null>(null);
  const [history, setHistory] = useState<{ id: string; code: string } | null>(null);

  const open = (
    target: { id: string | null; code: string; isNew: boolean },
    initial: { name?: string; description?: string; kind?: string; hosts?: string[] } = {},
  ) => {
    setForm({
      secret: "",
      name: initial.name ?? "",
      description: initial.description ?? "",
      kind: initial.kind ?? "token",
      reason: "",
      hosts: (initial.hosts ?? []).join("\n"),
    });
    setOwnerSpace(defaultSpace);
    setEditing(target);
  };

  const submit = () => {
    if (!editing) return;

    const allowed_hosts = form.hosts
      .split(/[\n,]/)
      .map((h) => h.trim())
      .filter(Boolean);
    const done = {
      onSuccess: () => {
        setEditing(null);
        toast.success(
          editing.isNew ? translate("host:m_c6b77165d808") : translate("host:m_f54b6aa3613c"),
        );
      },
      onError: (error: unknown) =>
        toast.error(translate("host:m_6309a3bb5ba4"), {
          description: error instanceof Error ? error.message : translate("host:m_4af4331eb2a6"),
        }),
    };
    if (editing.isNew) {
      setCreating(true);
      void newCode
        .create(form.name, ownerSpace, (code) =>
          create.mutateAsync({
            code,
            name: form.name.trim(),
            secret: form.secret,
            description: form.description,
            kind: form.kind,
            reason: form.reason,
            space_id: ownerSpace,
            allowed_hosts,
          }),
        )
        .then(done.onSuccess, done.onError)
        .finally(() => setCreating(false));
    } else if (editing.id) {
      update.mutate(
        {
          id: editing.id,
          payload: {
            name: form.name,
            secret: form.secret,
            description: form.description,
            kind: form.kind,
            reason: form.reason,
            allowed_hosts,
          },
        },
        done,
      );
    }
  };
  const saving = creating || update.isPending;

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_058f672b8779")}
        description={translate("host:m_311b1083d813")}
        actions={
          <Button size="sm" onClick={() => open({ id: null, code: "", isNew: true })}>
            <Plus /> {translate("host:m_9ef774b3220d")}{" "}
          </Button>
        }
      />

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {credentials.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : (credentials.data ?? []).length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRound />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_bbf1cc569c00")}</EmptyTitle>
                <EmptyDescription> {translate("host:m_2de8c1f50592")} </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                  <TableHead>{translate("host:m_f2bde54db6cd")}</TableHead>
                  <TableHead>{translate("host:m_1e9b3dc5ae01")}</TableHead>
                  <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
                  <TableHead>{translate("host:m_4262c45dc797")}</TableHead>
                  <TableHead>{translate("host:m_06b10c09b65f")}</TableHead>
                  <TableHead>{translate("host:m_b067526e73e5")}</TableHead>
                  <TableHead className="text-right">{translate("host:m_ed31fbb483ee")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(credentials.data ?? []).map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="max-w-48 truncate text-sm" title={row.name}>
                      {row.name || row.code}
                    </TableCell>
                    <TableCell>
                      <CodeValue className="text-xs" code={`{{secret.${row.code}}}`} />
                    </TableCell>
                    <TableCell>
                      <SpaceScopeBadge spaceId={row.space_id} />
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="rounded-sm text-[10px]">
                        {KINDS.find((k) => k.value === row.kind)?.label ?? row.kind}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground max-w-xs truncate text-sm">
                      {row.description || "—"}
                    </TableCell>
                    <TableCell className="text-xs">


                      <span className="text-muted-foreground">
                        {(row.spaces ?? []).length === 0
                          ? row.space_id
                            ? translate("host:m_2389be38fb5b")
                            : translate("host:m_075fa18c4d54")
                          : translate("host:m_0fc96f50f0e2", {
                              v0: row.space_id ? translate("host:m_0440fae9a0c9") : "",
                              v1: (row.spaces ?? []).length,
                            })}
                      </span>
                      {(row.allowed_hosts ?? []).length > 0 ? (
                        <Badge variant="outline" className="figure ml-1.5 rounded-sm text-[10px]">
                          {" "}
                          {translate("host:m_065742f30c95")} {(row.allowed_hosts ?? []).join("、")}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                      {formatInstant(row.updated_at)}
                      {row.actor_id ? (
                        <>
                          {" · "}
                          <UserRef id={row.actor_id} />
                        </>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={translate("host:m_16cdbac84b8c")}
                        onClick={() => setSharing(row.id)}
                      >
                        <Share2 />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={translate("host:m_6fd29579ab66")}
                        onClick={() => setHistory({ id: row.id, code: row.code })}
                      >
                        <History />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={translate("host:m_051836569928")}
                        onClick={() =>
                          open(
                            { id: row.id, code: row.code, isNew: false },
                            {
                              name: row.name,
                              description: row.description ?? "",
                              kind: row.kind,
                              hosts: row.allowed_hosts ?? [],
                            },
                          )
                        }
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-destructive size-8"
                        aria-label={translate("host:m_2f9daa828907")}
                        onClick={() => setConfirming({ id: row.id, label: row.name || row.code })}
                      >
                        <Trash2 />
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing?.isNew
                ? translate("host:m_9ef774b3220d")
                : translate("host:m_0f324c1d8ff3", { v0: editing?.code ?? "" })}
            </DialogTitle>
            <DialogDescription> {translate("host:m_89326d528ae3")} </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            {editing?.isNew && !scope ? (
              <Field>
                <FieldLabel htmlFor="c-owner">{translate("host:m_1e9b3dc5ae01")}</FieldLabel>
                <SpaceOwnerSelect id="c-owner" value={ownerSpace} onChange={setOwnerSpace} />
                <FieldDescription> {translate("host:m_56b13eecc7f7")} </FieldDescription>
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="c-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
              <Input
                id="c-name"
                placeholder={translate("host:m_8a89f862d173")}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <FieldDescription>{translate("host:m_c3d2183d4b32")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>{translate("host:m_f2bde54db6cd")}</FieldLabel>
              {editing && !editing.isNew ? (
                <CodeValue id="c-code" code={`{{secret.${editing.code}}}`} />
              ) : (
                <FieldDescription>
                  {translate("host:m_6b5835d09ff7")}{" "}
                  <span className="figure">{"{{secret.…}}"}</span>
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="c-secret">{translate("host:m_cda1d55c5231")}</FieldLabel>
              <Input
                id="c-secret"
                type="password"
                className="figure"
                autoComplete="new-password"
                placeholder={editing?.isNew ? "" : translate("host:m_e209c17481c0")}
                value={form.secret}
                onChange={(e) => setForm({ ...form, secret: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="c-kind">{translate("host:m_ba40014ff496")}</FieldLabel>
              <Select value={form.kind} onValueChange={(kind) => setForm({ ...form, kind })}>
                <SelectTrigger id="c-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {KINDS.map((k) => (
                    <SelectItem key={k.value} value={k.value}>
                      {localizedRecordField(k, "label", uiLocale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>{translate("host:m_d9f45fa74efa")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="c-desc">{translate("host:m_4262c45dc797")}</FieldLabel>
              <Input
                id="c-desc"
                placeholder={translate("host:m_23aefffe0e3d")}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="c-hosts">{translate("host:m_97c5b54a70bd")}</FieldLabel>
              <Textarea
                id="c-hosts"
                rows={2}
                className="figure"
                placeholder={translate("host:m_dd8d685e9dee")}
                value={form.hosts}
                onChange={(e) => setForm({ ...form, hosts: e.target.value })}
              />
              <FieldDescription> {translate("host:m_ff6b968c7997")} </FieldDescription>
            </Field>
            {form.secret ? (
              <Field>
                <FieldLabel htmlFor="c-reason">{translate("host:m_d8fbedbdc87b")}</FieldLabel>
                <Textarea
                  id="c-reason"
                  rows={2}
                  placeholder={translate("host:m_893596bca2ef")}
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                />
                <FieldDescription> {translate("host:m_be9c82051609")} </FieldDescription>
              </Field>
            ) : null}
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button
              disabled={
                saving || !editing || (editing.isNew && (!form.secret || !form.name.trim()))
              }
              onClick={submit}
            >
              {" "}
              {translate("host:m_a3030bf8f16d")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CredentialGrants credentialId={sharing} onClose={() => setSharing(null)} />

      <CredentialVersionHistory credential={history} onClose={() => setHistory(null)} />

      <AlertDialog open={confirming !== null} onOpenChange={(v) => !v && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {translate("host:m_83788b68bcbf")}
              {localizedRecordField(confirming, "label", uiLocale)}」？
            </AlertDialogTitle>
            <AlertDialogDescription>
              {" "}
              {translate("host:m_3dc1d52351dc")} <strong>{translate("host:m_086e2a525474")}</strong>
              {translate("host:m_c1e3f9d1fecd")}{" "}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                confirming &&
                remove.mutate(confirming.id, {
                  onSuccess: () => {
                    setConfirming(null);
                    toast.success(translate("host:m_077a6d37719a"));
                  },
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







function CredentialGrants({
  credentialId,
  onClose,
}: {
  credentialId: string | null;
  onClose: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const spaces = useSpaces();
  const credentials = useCredentials({ allSpaces: true });
  const grant = useCredentialGrant();
  const row = (credentials.data ?? []).find((c) => c.id === credentialId);
  const granted = new Set(row?.spaces ?? []);
  const teams = (spaces.data ?? []).filter((s) => !s.archived);

  return (
    <Dialog open={credentialId !== null} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            「{row?.name || row?.code}
            {translate("host:m_57c0a29a12be")}
          </DialogTitle>
          <DialogDescription>
            {" "}
            {translate("host:m_7dda5d6c0342")} <strong>{translate("host:m_c060e52cfea2")}</strong>
            {translate("host:m_7c76979c3e9f")}{" "}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          {teams.length === 0 ? (
            <p className="text-muted-foreground text-sm">{translate("host:m_1058026749de")}</p>
          ) : null}
          {teams.map((space) => (
            <div key={space.id} className="flex items-center gap-2 rounded-sm px-1 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm">
                {localizedRecordField(space, "name", uiLocale)}
              </span>
              <Badge variant="secondary" className="rounded-sm text-[10px]">
                {space.kind === "personal"
                  ? translate("host:m_15dec507959e")
                  : translate("host:m_acdf17f4e9c4")}
              </Badge>
              <Button
                variant={granted.has(space.id) ? "secondary" : "outline"}
                size="sm"
                className="h-7 w-16 text-xs"
                disabled={grant.isPending}
                onClick={() =>
                  credentialId &&
                  grant.mutate(
                    { id: credentialId, spaceId: space.id, granted: !granted.has(space.id) },
                    {
                      onSuccess: () =>
                        toast.success(
                          granted.has(space.id)
                            ? translate("host:m_0462a8aa7036")
                            : translate("host:m_521e65ffc7d0"),
                        ),
                      onError: (error) =>
                        toast.error(translate("host:m_c297150b3ee4"), {
                          description:
                            error instanceof ApiError
                              ? error.message
                              : translate("host:m_4af4331eb2a6"),
                        }),
                    },
                  )
                }
              >
                {granted.has(space.id)
                  ? translate("host:m_521e65ffc7d0")
                  : translate("host:m_6cf2531ab111")}
              </Button>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
