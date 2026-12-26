"use client";
import { useNewCode } from "@/lib/new-code";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { DeleteDialog } from "@/components/recycle/delete-dialog";
import { useRef, useState } from "react";
import { Database, Ellipsis, Pencil, Plug, Search, Share2, Table2 } from "lucide-react";
import { Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { SpaceConnectionControls } from "@/components/spaces/space-connections";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConnectionForm } from "@/components/connections/connection-form";
import { SpaceOwnerSelect, SpaceScopeBadge } from "@/components/space-scope";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { useSpace } from "@/components/space-provider";
import { ConnectionTableBrowser } from "@/components/connections/connection-table-browser";
import type { ConnectionSpec } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import {
  useCheckConnection,
  useConnectionKinds,
  useConnections,
  useSaveConnection,
} from "@/lib/hooks";

const t = (key: string) => translate(`common:settings.connections.${key}`);

const BLANK: ConnectionSpec = {

  id: "new",
  name: "",
  description: "",
  kind: "postgresql",
  dsn: "",
  default_schema: "",
  read_only: true,
  enabled: true,
};

export default function ConnectionsPage({
  scope,
  spaceId,
  spaceData,
}: { scope?: "space" | "platform"; spaceId?: string; spaceData?: SpaceConnectionControls } = {}) {
  const { locale: uiLocale } = useLocale();

  const { current } = useSpace();
  const defaultSpace =
    scope === "platform" ? null : scope === "space" ? (spaceId ?? null) : (current?.id ?? null);
  const connections = useConnections({ scope, spaceId });
  const kinds = useConnectionKinds().data ?? [];
  const save = useSaveConnection();
  const newCode = useNewCode("connection");
  const [saving, setSaving] = useState(false);
  const check = useCheckConnection();
  const [editing, setEditing] = useState<{ spec: ConnectionSpec; isNew: boolean } | null>(null);
  const [browsing, setBrowsing] = useState<ConnectionSpec | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [search, setSearch] = useState("");
  const matchesSearch = (name: string) =>
    name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const sources = (connections.data ?? []).filter((item) =>
    matchesSearch(localizedRecordField(item.spec, "name", uiLocale)),
  );
  const references = (spaceData?.references ?? []).filter(
    (row) =>
      (row.shared ||
        !(connections.data ?? []).some((item) => item.spec.id === row.connection_id)) &&
      matchesSearch(localizedRecordField(row, "name", uiLocale)),
  );
  const registration = (id: string) =>
    spaceData?.references.find((row) => !row.shared && row.connection_id === id);
  const canSource = (id: string, action: string) => !spaceData || spaceData.canSource(id, action);
  const canCreate =
    !spaceData ||
    (!spaceData.space.archived && spaceData.space.permissions.includes("connections.create"));
  const error = connections.error ?? spaceData?.error;

  const submit = () => {
    if (!editing) return;
    const { spec, isNew } = editing;
    setSaving(true);

    void (
      isNew
        ? newCode.create(spec.name, spec.space_id, (id) =>
            save.mutateAsync({ spec: { ...spec, id }, create: true }),
          )
        : save.mutateAsync({ spec, create: false })
    )
      .then(() => {
        setEditing(null);
        toast.success(isNew ? translate("host:m_8a6949d76fcf") : translate("host:m_b7b4d4fc3a97"));
      })
      .catch((error: unknown) =>
        toast.error(translate("host:m_6309a3bb5ba4"), {
          description: error instanceof Error ? error.message : translate("host:m_4af4331eb2a6"),
        }),
      )
      .finally(() => setSaving(false));
  };

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title={spaceData ? t("title") : translate("host:m_186be2232e2c")}
        description={spaceData ? t("description") : translate("host:m_26a5050d1e55")}
        actions={
          <div className="flex flex-wrap gap-2">
            {spaceData?.canRegister && (
              <Button variant="outline" size="sm" onClick={() => spaceData.onRegister()}>
                <Share2 className="size-3.5" />
                {t("addExisting")}
              </Button>
            )}
            {canCreate && (
              <Button
                size="sm"
                onClick={(event) => {
                  trigger.current = event.currentTarget;
                  setEditing({

                    spec: { ...BLANK, space_id: defaultSpace },
                    isNew: true,
                  });
                }}
              >
                <Plug /> {translate("host:m_635af95454b8")}{" "}
              </Button>
            )}
          </div>
        }
      />


      {scope === "platform" && (
        <Alert>
          <AlertDescription>{translate("host:m_5db57f1ee54b")}</AlertDescription>
        </Alert>
      )}

      <section className="space-y-3 border-t pt-6">
        <div>
          <h2 className="text-sm font-semibold">{t("listTitle")}</h2>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            {t("listDescription")}
          </p>
        </div>
        <div className="relative max-w-sm">
          <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
          <Input
            aria-label={t("search")}
            placeholder={t("search")}
            className="pl-9"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}
        <div className="min-h-52 overflow-hidden rounded-md border">
          {connections.isLoading || spaceData?.pending ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : sources.length === 0 && references.length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Database />
                </EmptyMedia>
                <EmptyTitle>
                  {search ? t("emptySearch") : translate("host:m_64f90b107ad5")}
                </EmptyTitle>
                <EmptyDescription> {translate("host:m_d14ea8acdb43")} </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table data-connection-table="">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                  <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
                  <TableHead>{t("access")}</TableHead>
                  <TableHead>{t("tables")}</TableHead>
                  <TableHead>{translate("host:m_85788192fbeb")}</TableHead>
                  <TableHead className="w-56 text-right">
                    {translate("host:m_ed31fbb483ee")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sources.map((item) => (
                  <TableRow key={item.spec.id}>
                    <TableCell>
                      <div className="max-w-96 truncate text-sm font-medium" title={item.spec.name}>
                        {localizedRecordField(item.spec, "name", uiLocale)}
                      </div>
                      {item.spec.description && (
                        <p className="text-muted-foreground mt-1 max-w-96 truncate text-xs">
                          {localizedRecordField(item.spec, "description", uiLocale)}
                        </p>
                      )}
                      {item.spec.name !== (item.spec.code || item.spec.id) && (
                        <div
                          className="figure text-muted-foreground max-w-96 truncate text-xs"
                          title={item.spec.id}
                        >
                          {item.spec.code || item.spec.id}
                        </div>
                      )}
                    </TableCell>
                    <TableCell data-label={translate("host:m_ba40014ff496")}>
                      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                        <Database className="size-3.5" />
                        {kinds.find((kind) => kind.kind === item.spec.kind)?.label ??
                          item.spec.kind}
                      </span>
                    </TableCell>
                    <TableCell data-label={t("access")}>
                      <SpaceScopeBadge spaceId={item.spec.space_id} />
                      <p className="text-muted-foreground mt-1 text-xs">
                        {item.spec.read_only
                          ? translate("host:m_3b5ec3533b0e")
                          : translate("host:m_a3bc3e79fc0d")}
                      </p>
                    </TableCell>
                    <TableCell data-label={t("tables")} className="text-muted-foreground text-xs">
                      {registration(item.spec.id)?.all_tables
                        ? translate("host:m_31b078db5ee3", {
                            v0: registration(item.spec.id)?.excluded?.length ?? 0,
                          })
                        : (registration(item.spec.id)?.tables.length ?? t("allTables"))}
                    </TableCell>
                    <TableCell data-label={translate("host:m_85788192fbeb")} className="text-xs">
                      {item.last_check_ok === true ? (
                        <span className="text-success-foreground">
                          {" "}
                          {translate("host:m_df6df46dfd3b")}{" "}
                          {item.last_checked_at ? formatInstant(item.last_checked_at) : ""}
                        </span>
                      ) : item.last_check_ok === false ? (
                        <span className="text-destructive" title={item.last_check_error ?? ""}>
                          {" "}
                          {translate("host:m_80a09e565792")}{" "}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          {translate("host:m_44dcd6ef4f80")}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8"
                          disabled={!canSource(item.spec.id, "edit") || check.isPending}
                          title={translate("host:m_63aae4dc517e")}
                          onClick={() =>
                            check.mutate(item.spec.id, {
                              onSuccess: (result) =>
                                result.ok
                                  ? toast.success(translate("host:m_62c7e693176f"), {
                                      description: `${result.elapsed_ms} ms · ${(result.server_version ?? "").slice(0, 60)}`,
                                    })
                                  : toast.error(translate("host:m_80a09e565792"), {
                                      description: result.message,
                                    }),
                              onError: (failure) =>
                                toast.error(t("test"), { description: failure.message }),
                            })
                          }
                        >
                          {check.isPending && check.variables === item.spec.id && <Spinner />}
                          {t("test")}
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8"
                              aria-label={`${t("actions")} · ${item.spec.name}`}
                              onPointerDown={(event) => {

                                trigger.current = event.currentTarget;
                                spaceData?.rememberTrigger(event.currentTarget);
                              }}
                              onFocus={(event) => {
                                trigger.current = event.currentTarget;
                                spaceData?.rememberTrigger(event.currentTarget);
                              }}
                            >
                              <Ellipsis />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-44">
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                disabled={
                                  !canSource(item.spec.id, "use") ||
                                  !canSource(item.spec.id, "preview")
                                }
                                onSelect={() => setBrowsing(item.spec)}
                              >
                                <Table2 />
                                {translate("host:m_c3b0dfb2dbfa")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={!canSource(item.spec.id, "edit")}
                                onSelect={() => setEditing({ spec: item.spec, isNew: false })}
                              >
                                <Pencil />
                                {translate("host:m_051836569928")}
                              </DropdownMenuItem>
                              {registration(item.spec.id) && (
                                <DropdownMenuItem
                                  onSelect={() => spaceData?.onAccess(registration(item.spec.id)!)}
                                >
                                  <Share2 />
                                  {t("access")}
                                </DropdownMenuItem>
                              )}
                              {!registration(item.spec.id) && spaceData?.canRegister && (
                                <DropdownMenuItem
                                  disabled={
                                    !spaceData.canRegister || !canSource(item.spec.id, "share")
                                  }
                                  onSelect={() => spaceData.onRegister(item.spec.id)}
                                >
                                  <Share2 />
                                  {t("registerTitle")}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                variant="destructive"
                                disabled={!canSource(item.spec.id, "delete")}
                                onSelect={() => setConfirming(item.spec.id)}
                              >
                                <Trash2 />
                                {translate("host:m_2f9daa828907")}
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {references.map((row) => (
                  <TableRow key={`reference:${row.id}`}>
                    <TableCell>
                      <div className="max-w-96 truncate text-sm font-medium">
                        {localizedRecordField(row, "name", uiLocale)}
                      </div>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {row.shared ? t("received") : t("registered")}
                      </p>
                    </TableCell>
                    <TableCell data-label={translate("host:m_ba40014ff496")}>
                      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                        <Database className="size-3.5" />
                        {kinds.find((kind) => kind.kind === row.kind)?.label ?? row.kind}
                      </span>
                    </TableCell>
                    <TableCell data-label={t("access")} className="text-muted-foreground text-xs">
                      {spaceData?.allSpaces.find((space) => space.id === row.source_space_id)
                        ?.name ?? row.source_space_id}
                      <p className="mt-1">{t("restricted")}</p>
                    </TableCell>
                    <TableCell data-label={t("tables")} className="text-xs">
                      {row.tables.length}
                    </TableCell>
                    <TableCell
                      data-label={translate("host:m_85788192fbeb")}
                      className="text-muted-foreground text-xs"
                    >
                      —
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => spaceData?.onAccess(row)}>
                        {t("access")}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>

      <Dialog open={editing !== null} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent
          className="max-h-[88dvh] overflow-y-auto sm:max-w-lg"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.current?.isConnected) trigger.current.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editing?.isNew ? translate("host:m_635af95454b8") : editing?.spec.name}
            </DialogTitle>
            <DialogDescription> {translate("host:m_4e2a74c2b2e7")} </DialogDescription>
          </DialogHeader>
          {editing ? (





            <form
              id="connection-form"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {editing.isNew && !scope ? (
                <Field className="mb-4">
                  <FieldLabel htmlFor="connection-owner">
                    {translate("host:m_1e9b3dc5ae01")}
                  </FieldLabel>
                  <SpaceOwnerSelect
                    id="connection-owner"
                    value={editing.spec.space_id}
                    onChange={(space_id) =>
                      setEditing({ ...editing, spec: { ...editing.spec, space_id } })
                    }
                  />
                  <FieldDescription> {translate("host:m_def5876e3032")} </FieldDescription>
                </Field>
              ) : null}
              <ConnectionForm


                key={editing.spec.id}
                spec={editing.spec}
                isNew={editing.isNew}
                kinds={kinds}
                onChange={(spec) => setEditing({ ...editing, spec })}
              />
            </form>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button type="submit" form="connection-form" disabled={saving}>
              {saving ? <Spinner /> : null} {translate("host:m_a3030bf8f16d")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConnectionTableBrowser connection={browsing} onOpenChange={(v) => !v && setBrowsing(null)} />

      {confirming && (
        <DeleteDialog
          target={{ name: confirming, path: `/connections/${encodeURIComponent(confirming)}` }}
          onClose={() => setConfirming(null)}
        />
      )}
    </div>
  );
}
