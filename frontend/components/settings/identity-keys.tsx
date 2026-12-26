"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Info, KeyRound, Pencil, Star } from "lucide-react";
import { Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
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
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { ApiError } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import type { IdentityKeyOut, KeyRuleIn, OidcProviderOut } from "@/lib/contracts.gen";
import {
  DEFAULT_KEY_CLAIM,
  cellToRule,
  isValidKeyId,
  keyMapEqual,
  keyMapIsComplete,
  ruleToCell,
  withRule,
  type KeyCell,
  type KeyMap,
} from "@/lib/identity-keys";
import {
  useDeleteIdentityKey,
  useIdentityKeys,
  useSaveIdentityKey,
} from "@/lib/identity-key-hooks";
import { useSaveOidcProvider } from "@/lib/hooks";

const DEFAULT_TENANT = "default";
const tenantOf = (provider: OidcProviderOut) => provider.tenant_id ?? DEFAULT_TENANT;

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6");








export function IdentityKeys({ providers }: { providers: OidcProviderOut[] }) {

  useLocale();
  const client = useQueryClient();


  const tenants = Array.from(new Set([DEFAULT_TENANT, ...providers.map(tenantOf)]));
  const [picked, setPicked] = useState(DEFAULT_TENANT);
  const tenant = tenants.includes(picked) ? picked : DEFAULT_TENANT;
  const columns = providers.filter((provider) => tenantOf(provider) === tenant);

  const keys = useIdentityKeys(tenant);
  const list = keys.data ?? [];
  const keyIds = new Set(list.map((key) => key.id));
  const save = useSaveIdentityKey(tenant);
  const remove = useDeleteIdentityKey(tenant);
  const saveProvider = useSaveOidcProvider();

  const [dialog, setDialog] = useState<{ edit: IdentityKeyOut | null } | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Record<string, KeyMap>>({});
  const [saving, setSaving] = useState(false);


  const prune = (map: KeyMap | undefined): KeyMap =>
    Object.fromEntries(Object.entries(map ?? {}).filter(([id]) => keyIds.has(id)));
  const shown = (provider: OidcProviderOut): KeyMap =>
    prune(drafts[provider.id] ?? provider.key_map);
  const dirty = columns.filter(
    (provider) =>
      drafts[provider.id] !== undefined &&
      !keyMapEqual(prune(drafts[provider.id]), prune(provider.key_map)),
  );
  const incomplete = dirty.some((provider) => !keyMapIsComplete(shown(provider)));

  const setRule = (provider: OidcProviderOut, keyId: string, rule: KeyRuleIn | undefined) =>
    setDrafts((current) => ({
      ...current,
      [provider.id]: withRule(current[provider.id] ?? provider.key_map, keyId, rule),
    }));

  async function saveRules() {
    setSaving(true);
    try {
      for (const provider of dirty) {
        await saveProvider.mutateAsync({
          id: provider.id,
          display_name: provider.display_name,
          issuer: provider.issuer,
          client_id: provider.client_id,

          scopes: provider.scopes,
          claim_map: provider.claim_map,
          enabled: provider.enabled,
          tenant_id: tenantOf(provider),
          auto_provision: provider.auto_provision ?? false,

          protocol: provider.protocol === "oauth2" ? "oauth2" : "oidc",
          endpoints: provider.endpoints ?? {},
          match: provider.match ?? {},
          match_linked: provider.match_linked ?? false,
          key_map: shown(provider),
        });
        setDrafts(({ [provider.id]: _saved, ...rest }) => rest);
      }
      toast.success(translate("host:m_0c31c1966113"));
    } catch (error) {
      toast.error(translate("host:m_6309a3bb5ba4"), { description: messageOf(error) });
    } finally {
      setSaving(false);

      void client.invalidateQueries({ queryKey: ["identity-keys"] });
    }
  }

  async function removeKey(key: IdentityKeyOut) {
    const ok = await confirmDialog({
      title: translate("host:m_86f07201c697", { v0: key.name }),
      description: translate("host:m_c4d326d738ec"),
      confirmLabel: translate("host:m_2f9daa828907"),
      cancelLabel: translate("host:m_2cd0f3be8738"),
      destructive: true,
    });
    if (!ok) return;
    setRemoveError(null);
    remove.mutate(key.id, {
      onSuccess: () => {

        void client.invalidateQueries({ queryKey: ["oidc-providers"] });
        toast.success(translate("host:m_acdefb7e70d3"));
      },

      onError: (error) => setRemoveError(messageOf(error)),
    });
  }

  return (
    <section className="space-y-3" data-testid="identity-keys">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl space-y-1">
          <h2 className="text-base font-medium">{translate("host:m_9eeca6e051d0")}</h2>
          <p className="text-muted-foreground text-sm">{translate("host:m_928104c6986d")}</p>
        </div>
        <div className="flex items-center gap-2">
          {tenants.length > 1 ? (
            <Select value={tenant} onValueChange={setPicked}>
              <SelectTrigger
                size="sm"
                aria-label={translate("host:m_7028f43765f7")}
                className="figure"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tenants.map((id) => (
                  <SelectItem key={id} value={id} className="figure">
                    {id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => setDialog({ edit: null })}>
            <Plus /> {translate("host:m_9a61710e8f11")}
          </Button>
        </div>
      </div>

      <Alert role="note">
        <Info />
        <AlertTitle>{translate("host:m_3d543b73784e")}</AlertTitle>
        <AlertDescription>
          <p>{translate("host:m_5d24cad91a2e")}</p>
          <p>{translate("host:m_52723bf544b9")}</p>
        </AlertDescription>
      </Alert>

      {removeError ? (
        <Alert variant="destructive">
          <AlertTitle>{translate("host:m_b262b3ab7bda")}</AlertTitle>
          <AlertDescription>{removeError}</AlertDescription>
        </Alert>
      ) : null}

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {keys.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : keys.isError ? (
            <p className="text-destructive p-4 text-sm">{messageOf(keys.error)}</p>
          ) : list.length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRound />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_5276022410af")}</EmptyTitle>
                <EmptyDescription>{translate("host:m_04a19210e2c5")}</EmptyDescription>
              </EmptyHeader>
              <Button variant="outline" size="sm" onClick={() => setDialog({ edit: null })}>
                <Plus /> {translate("host:m_9a61710e8f11")}
              </Button>
            </Empty>
          ) : (
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{translate("host:m_9eeca6e051d0")}</TableHead>
                    {columns.map((provider) => (
                      <TableHead key={provider.id} className="min-w-48">
                        <span className="text-foreground">{provider.display_name}</span>
                        {provider.enabled ? null : (
                          <Badge variant="outline" className="ml-1.5 rounded-sm text-[10px]">
                            {translate("host:m_a8c3698b5b8c")}
                          </Badge>
                        )}
                      </TableHead>
                    ))}
                    <TableHead className="text-right whitespace-nowrap">
                      {translate("host:m_d3123503c5e5")}
                    </TableHead>
                    <TableHead className="text-right whitespace-nowrap">
                      {translate("host:m_3387539a179f")}
                    </TableHead>
                    <TableHead className="w-24 text-right">
                      {translate("host:m_ed31fbb483ee")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((key) => (
                    <TableRow key={key.id}>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7 shrink-0"
                            aria-pressed={key.is_default}
                            aria-label={
                              key.is_default
                                ? translate("host:m_421147f08805")
                                : translate("host:m_69ebfd0eac56")
                            }
                            title={translate("host:m_da6366025440")}
                            disabled={save.isPending}
                            onClick={() =>
                              save.mutate(
                                {
                                  id: key.id,
                                  body: { name: key.name, is_default: !key.is_default },
                                },
                                {
                                  onError: (error) =>
                                    toast.error(translate("host:m_6309a3bb5ba4"), {
                                      description: messageOf(error),
                                    }),
                                },
                              )
                            }
                          >
                            <Star
                              className={
                                key.is_default
                                  ? "fill-warning text-warning"
                                  : "text-muted-foreground"
                              }
                            />
                          </Button>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium">{key.name}</div>
                            <div className="figure text-muted-foreground text-xs">{key.id}</div>
                          </div>
                        </div>
                      </TableCell>
                      {columns.map((provider) => (
                        <TableCell key={provider.id} className="align-top">
                          <RuleCell
                            rule={shown(provider)[key.id]}
                            onChange={(rule) => setRule(provider, key.id, rule)}
                          />
                        </TableCell>
                      ))}
                      <TableCell className="figure text-right text-sm">
                        {translate("host:m_a4e67b0d6efb", { v0: key.rules })}
                      </TableCell>
                      <TableCell className="figure text-right text-sm">
                        {key.pending > 0 ? (
                          translate("host:m_44e42fcbfd11", { v0: key.pending })
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={translate("host:m_051836569928")}
                          onClick={() => setDialog({ edit: key })}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-destructive size-8"
                          aria-label={translate("host:m_2f9daa828907")}
                          disabled={remove.isPending}
                          onClick={() => void removeKey(key)}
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
          {list.length > 0 && columns.length === 0 ? (
            <p className="text-muted-foreground border-t px-4 py-3 text-xs">
              {translate("host:m_190b5d52ed6e")}
            </p>
          ) : null}
          {dirty.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
              <span
                className={
                  incomplete ? "text-destructive text-xs" : "text-muted-foreground text-xs"
                }
              >
                {incomplete
                  ? translate("host:m_adb37611c240")
                  : translate("host:m_ec0afe80a5bc", {
                      v0: dirty.length,
                    })}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={saving}
                  onClick={() =>
                    setDrafts((current) =>
                      Object.fromEntries(
                        Object.entries(current).filter(
                          ([id]) => !dirty.some((provider) => provider.id === id),
                        ),
                      ),
                    )
                  }
                >
                  {translate("host:m_9b7824cefa1e")}
                </Button>
                <Button size="sm" disabled={saving || incomplete} onClick={() => void saveRules()}>
                  {saving ? <Spinner /> : null} {translate("host:m_a3030bf8f16d")}
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {dialog ? (
        <KeyDialog
          key={dialog.edit?.id ?? "new"}
          tenant={tenant}
          editing={dialog.edit}
          takenIds={list.map((key) => key.id)}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}


function RuleCell({
  rule,
  onChange,
}: {
  rule: KeyRuleIn | undefined;
  onChange: (rule: KeyRuleIn | undefined) => void;
}) {
  const claim = rule?.claim.trim() || DEFAULT_KEY_CLAIM;
  const blank = rule !== undefined && rule.claim.trim() === "";
  return (
    <div className="flex min-w-44 flex-col gap-1.5">
      <Select
        value={ruleToCell(rule)}
        onValueChange={(cell) => onChange(cellToRule(cell as KeyCell, rule?.claim))}
      >
        <SelectTrigger size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="off">{translate("host:m_3bed22164987")}</SelectItem>
          <SelectItem value="whole">{translate("host:m_d48ce6f10726", { v0: claim })}</SelectItem>
          <SelectItem value="before_at">
            {translate("host:m_9350138b638c", { v0: claim })}
          </SelectItem>
        </SelectContent>
      </Select>
      {rule ? (
        <Input
          className="figure h-7 text-xs"
          aria-label={translate("host:m_0cc029356d99")}
          aria-invalid={blank}
          maxLength={128}
          placeholder={DEFAULT_KEY_CLAIM}
          value={rule.claim}

          onChange={(event) => onChange({ ...rule, claim: event.target.value })}
        />
      ) : null}
    </div>
  );
}


function KeyDialog({
  tenant,
  editing,
  takenIds,
  onClose,
}: {
  tenant: string;
  editing: IdentityKeyOut | null;
  takenIds: string[];
  onClose: () => void;
}) {
  const save = useSaveIdentityKey(tenant);
  const [id, setId] = useState(editing?.id ?? "");
  const [name, setName] = useState(editing?.name ?? "");
  const [isDefault, setIsDefault] = useState(editing?.is_default ?? false);

  const idTrimmed = id.trim();

  const idError = editing
    ? null
    : idTrimmed === ""
      ? null
      : takenIds.includes(idTrimmed)
        ? translate("host:m_5ce333565ad9")
        : isValidKeyId(idTrimmed)
          ? null
          : translate("host:m_68740c6a669f");
  const ready = name.trim() !== "" && (editing !== null || (idTrimmed !== "" && idError === null));

  const submit = () => {
    if (!ready) return;
    save.mutate(
      { id: editing?.id ?? idTrimmed, body: { name: name.trim(), is_default: isDefault } },
      {
        onSuccess: () => {
          onClose();
          toast.success(translate("host:m_1bd91a7d0c53"));
        },
        onError: (error) =>
          toast.error(translate("host:m_6309a3bb5ba4"), { description: messageOf(error) }),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editing ? translate("host:m_8f6bc9743507") : translate("host:m_9a61710e8f11")}
          </DialogTitle>
          <DialogDescription>{translate("host:m_c5661521ac9f")}</DialogDescription>
        </DialogHeader>
        <form
          id="identity-key-form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ik-name">{translate("host:m_4587cc06a981")}</FieldLabel>
              <Input
                id="ik-name"
                required
                maxLength={100}
                placeholder={translate("host:m_b1fd5b365a6f")}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ik-id">{translate("host:m_fc14772145c2")}</FieldLabel>
              <Input
                id="ik-id"
                required
                disabled={editing !== null}
                maxLength={32}
                className="figure"
                placeholder="workno"
                aria-invalid={idError !== null}
                value={id}
                onChange={(event) => setId(event.target.value)}
              />
              {idError ? (
                <p className="text-destructive text-xs">{idError}</p>
              ) : (
                <FieldDescription>{translate("host:m_f1ab45b3aa0a")}</FieldDescription>
              )}
            </Field>
            <Field orientation="horizontal">
              <div className="grid gap-1">
                <FieldLabel htmlFor="ik-default">{translate("host:m_8466c46156b4")}</FieldLabel>
                <FieldDescription>{translate("host:m_23844b10ab03")}</FieldDescription>
              </div>
              <Switch id="ik-default" checked={isDefault} onCheckedChange={setIsDefault} />
            </Field>
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button type="submit" form="identity-key-form" disabled={!ready || save.isPending}>
            {save.isPending ? <Spinner /> : null} {translate("host:m_a3030bf8f16d")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
