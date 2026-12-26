"use client";

import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Share2 } from "lucide-react";
import { Eye } from "@/components/icons/animated";
import { toast } from "sonner";
import { localizedRecordField } from "@/i18n/record-text";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, request } from "@/lib/api";
import { useConnections, useConnectionSchemas, useConnectionTables } from "@/lib/hooks";
import { useGovernance } from "@/lib/authorization-hooks";
import { useSpaceIdentity } from "@/lib/space-hooks";
import { spaceQueryKey } from "@/lib/space-selection";
import type {
  ConnectionScope,
  ConnectionTableScope,
  SpaceConnectionSummary,
  SpaceSummary,
  TableDetail,
} from "@/lib/contracts.gen";

const t = (key: string) => translate(`common:settings.connections.${key}`);
const tableKey = (table: ConnectionTableScope) => `${table.schema_name ?? ""}\u0000${table.name}`;

const refKey = (table: { schema_name?: string; name: string }) =>
  `${(table.schema_name ?? "").toLocaleLowerCase()}\u0000${table.name.toLocaleLowerCase()}`;

const CROSS_SPACE = false;

export type SpaceConnectionControls = {
  space: SpaceSummary;
  allSpaces: SpaceSummary[];
  references: SpaceConnectionSummary[];
  pending: boolean;
  error: Error | null;
  canRegister: boolean;
  canSource: (id: string, action: string) => boolean;
  onAccess: (row: SpaceConnectionSummary) => void;
  onRegister: (connectionId?: string) => void;
  rememberTrigger: (element: HTMLElement) => void;
};


export function SpaceConnectionManager({
  space,
  allSpaces,
  children,
}: {
  space: SpaceSummary;
  allSpaces: SpaceSummary[];
  children: (controls: SpaceConnectionControls) => ReactNode;
}) {
  const { locale: uiLocale } = useLocale();
  const { tenant, actor, me } = useSpaceIdentity();
  const queryClient = useQueryClient();
  const base = `/spaces/${encodeURIComponent(space.id)}/connections`;
  const key = spaceQueryKey(tenant, actor, space.id, "connections");
  const canUse = space.permissions.includes("connections.use");



  const canShare =
    CROSS_SPACE && !space.archived && space.permissions.includes("connections.share");
  const canRegister = CROSS_SPACE && me.data?.role === "admin" && canShare && tenant === "default";
  const referencesEnabled = !!actor && tenant === "default" && canUse;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<SpaceConnectionSummary[]>(base, signal),
    enabled: referencesEnabled,
    staleTime: 0,
    gcTime: 0,
  });
  const resources = useGovernance(space.id, "resources");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const captureTrigger = () => {
    const active = document.activeElement;

    if (active instanceof HTMLButtonElement && active.isConnected && !active.disabled)
      trigger.current = active;
  };
  const [accessRow, setAccessRow] = useState<SpaceConnectionSummary | null>(null);
  const [registering, setRegistering] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [sharedTables, setSharedTables] = useState<ConnectionTableScope[]>([]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [sample, setSample] = useState<{
    row: SpaceConnectionSummary;
    table: ConnectionTableScope;
  } | null>(null);
  const change = useMutation({
    mutationFn: ({
      path,
      body,
      method,
    }: {
      path: string;
      body?: unknown;
      method: "PUT" | "DELETE";
    }) => request(`${base}${path}`, { method, body }),

    onSettled: () => queryClient.invalidateQueries({ queryKey: spaceQueryKey(tenant, actor) }),
  });
  const preview = useQuery({
    queryKey: [...key, "preview", sample?.row.id, sample?.table.schema_name, sample?.table.name],
    queryFn: ({ signal }) =>
      api.get<TableDetail>(
        `${base}/${encodeURIComponent(sample!.row.id)}/tables/${encodeURIComponent(sample!.table.name)}/preview?schema=${encodeURIComponent(sample!.table.schema_name ?? "")}`,
        signal,
      ),
    enabled: !!sample,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const currentRow =
    referencesEnabled && query.isSuccess && !query.isError
      ? (query.data.find((row) => row.id === accessRow?.id) ?? null)
      : null;
  const controls: SpaceConnectionControls = {
    space,
    allSpaces,
    references: referencesEnabled ? (query.data ?? []) : [],

    pending: referencesEnabled && query.isLoading,
    error: (referencesEnabled ? query.error : null) ?? resources.error,
    canRegister,
    canSource: (id, action) =>
      !space.archived &&
      !!resources.data?.items
        .find((row) => row.kind === "connection" && row.id === id)
        ?.permissions.some((permission) => permission === action),
    rememberTrigger: (element) => {
      if (element instanceof HTMLButtonElement && element.isConnected && !element.disabled)
        trigger.current = element;
    },
    onAccess: (row) => {
      captureTrigger();
      change.reset();
      setTarget("");
      setSharedTables(row.tables);
      setConfirmRemove(false);
      setAccessRow(row);
    },
    onRegister: (id = "") => {
      captureTrigger();
      change.reset();
      setRegistering(id);
    },
  };
  const applyShare = async (method: "PUT" | "DELETE") => {
    if (!currentRow || !target) return;
    try {
      await change.mutateAsync({
        method,
        path: `/${encodeURIComponent(currentRow.id)}/grants/${encodeURIComponent(target)}`,

        body:
          method !== "PUT"
            ? undefined
            : currentRow.all_tables
              ? {
                  all_tables: true,
                  excluded: currentRow.excluded ?? [],
                  preview: currentRow.preview_all ?? false,
                }
              : { tables: sharedTables },
      });
      toast.success(
        method === "PUT" ? translate("host:m_a23f67e98b62") : translate("host:m_837b20014c4c"),
      );
    } catch {

    }
  };
  return (
    <>
      {children(controls)}
      {tenant && tenant !== "default" && (
        <p className="text-muted-foreground text-sm">{translate("host:m_3e7cad1e32cd")}</p>
      )}
      <Dialog open={accessRow !== null} onOpenChange={(open) => !open && setAccessRow(null)}>
        <DialogContent
          className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (registering === null && trigger.current?.isConnected) trigger.current.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {currentRow ? localizedRecordField(currentRow, "name", uiLocale) : t("access")}
            </DialogTitle>
            <DialogDescription>
              {currentRow?.shared ? t("sharedHelp") : t("accessHelp")}
            </DialogDescription>
          </DialogHeader>
          {accessRow && !currentRow && (
            <Alert variant="destructive">
              <AlertDescription>
                {query.error?.message ?? t("connectionUnavailable")}
              </AlertDescription>
            </Alert>
          )}
          {currentRow && (
            <>
              <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="secondary">{currentRow.kind}</Badge>
                <span>{t("source")}</span>
                <span className="text-foreground">
                  {allSpaces.find((item) => item.id === currentRow.source_space_id)?.name ??
                    currentRow.source_space_id}
                </span>
              </div>
              {change.error && (
                <Alert variant="destructive">
                  <AlertDescription>{change.error.message}</AlertDescription>
                </Alert>
              )}
              {currentRow.all_tables ? (
                <div className="space-y-1 rounded-md border p-3 text-xs">
                  <p className="font-medium">
                    {translate("host:m_31b078db5ee3", { v0: currentRow.excluded?.length ?? 0 })}
                  </p>
                  {currentRow.preview_all && (
                    <p className="text-muted-foreground">{translate("host:m_31b4827684be")}</p>
                  )}
                  {(currentRow.excluded ?? []).map((table) => (
                    <p key={refKey(table)} className="text-muted-foreground font-mono line-through">
                      {table.schema_name ? `${table.schema_name}.` : ""}
                      {table.name}
                    </p>
                  ))}
                </div>
              ) : (
                <div className="overflow-hidden rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("tables")}</TableHead>
                        <TableHead className="text-right">{t("preview")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {currentRow.tables.map((table) => (
                        <TableRow key={tableKey(table)}>
                          <TableCell className="font-mono text-xs">
                            {table.schema_name ? `${table.schema_name}.` : ""}
                            {table.name}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!table.preview}
                              onClick={(event) => {
                                previewTrigger.current = event.currentTarget;
                                setSample({ row: currentRow, table });
                              }}
                            >
                              <Eye className="size-3.5" />
                              {t("preview")}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {!currentRow.tables.length && (
                        <TableRow>
                          <TableCell colSpan={2}>{t("emptyTables")}</TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              )}
              {!currentRow.shared && canShare && (
                <section className="space-y-4 border-t pt-4">
                  <div>
                    <h3 className="text-sm font-semibold">{t("shareTitle")}</h3>
                    <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                      {t("shareHelp")}
                    </p>
                  </div>
                  <Select value={target} onValueChange={setTarget}>
                    <SelectTrigger
                      aria-label={translate("host:m_9c0f4366998b", { v0: currentRow.name })}
                    >
                      <SelectValue placeholder={translate("host:m_85fb6362dc50")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {allSpaces
                          .filter(
                            (item) =>
                              item.id !== space.id && item.kind === "team" && !item.archived,
                          )
                          .map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {localizedRecordField(item, "name", uiLocale)}
                            </SelectItem>
                          ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {currentRow.all_tables ? (
                    <p className="text-muted-foreground text-xs">
                      {translate("host:m_2c11c62eae96")}
                    </p>
                  ) : (
                    <fieldset className="max-h-40 space-y-2 overflow-y-auto">
                      <legend className="text-muted-foreground mb-2 text-xs">
                        {t("shareSelection")}
                      </legend>
                      {currentRow.tables.map((table) => (
                        <Label key={tableKey(table)} className="flex items-center gap-2 text-xs">
                          <Checkbox
                            checked={sharedTables.some(
                              (selected) => tableKey(selected) === tableKey(table),
                            )}
                            onCheckedChange={(checked) =>
                              setSharedTables((old) =>
                                checked === true
                                  ? [
                                      ...old.filter((item) => tableKey(item) !== tableKey(table)),
                                      table,
                                    ]
                                  : old.filter((item) => tableKey(item) !== tableKey(table)),
                              )
                            }
                          />
                          {table.schema_name ? `${table.schema_name}.` : ""}
                          {table.name}
                        </Label>
                      ))}
                    </fieldset>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={
                        !target ||
                        (!currentRow.all_tables && !sharedTables.length) ||
                        change.isPending
                      }
                      onClick={() => void applyShare("PUT")}
                    >
                      <Share2 className="size-3.5" />
                      {translate("host:m_b2edca1d81cb")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!target || change.isPending}
                      onClick={() => void applyShare("DELETE")}
                    >
                      {translate("host:m_9c8dc3dfa68f")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t pt-3">
                    {canRegister && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setAccessRow(null);
                          setRegistering(currentRow.connection_id);
                        }}
                      >
                        {t("registerTitle")}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      disabled={change.isPending}
                      onClick={() => setConfirmRemove(true)}
                    >
                      {translate("host:m_0f7f6afb91e8")}
                    </Button>
                  </div>
                  {confirmRemove && (
                    <Alert variant="destructive">
                      <AlertDescription className="space-y-3">
                        <p>{translate("host:m_2a47a3114650")}</p>
                        <div className="flex gap-2">
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={change.isPending}
                            onClick={async () => {
                              try {
                                await change.mutateAsync({
                                  method: "DELETE",
                                  path: `/${encodeURIComponent(currentRow.id)}/registration`,
                                });
                                setAccessRow(null);
                                toast.success(t("registrationRemoved"));
                              } catch {

                              }
                            }}
                          >
                            {translate("host:m_0f7f6afb91e8")}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setConfirmRemove(false)}
                          >
                            {translate("host:m_2cd0f3be8738")}
                          </Button>
                        </div>
                      </AlertDescription>
                    </Alert>
                  )}
                </section>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={registering !== null && canRegister}
        onOpenChange={(open) => !open && setRegistering(null)}
      >
        <DialogContent
          className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.current?.isConnected) trigger.current.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("registerTitle")}</DialogTitle>
            <DialogDescription>{t("registerHelp")}</DialogDescription>
          </DialogHeader>
          {change.error && (
            <Alert variant="destructive">
              <AlertDescription>{change.error.message}</AlertDescription>
            </Alert>
          )}
          {registering !== null && canRegister && (
            <RegisterConnection
              key={registering || "choose"}
              initialConnectionId={registering}
              initial={query.data?.find((row) => !row.shared && row.connection_id === registering)}
              pending={change.isPending}
              onSave={async (id, scope) => {
                await change.mutateAsync({
                  method: "PUT",
                  path: `/${encodeURIComponent(id)}/registration`,
                  body: scope,
                });
                setRegistering(null);
                toast.success(translate("host:m_a2bb94d29548"));
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={sample !== null} onOpenChange={(open) => !open && setSample(null)}>
        <DialogContent
          className="max-h-[88dvh] overflow-y-auto sm:max-w-4xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (previewTrigger.current?.isConnected) previewTrigger.current.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {sample?.table.schema_name ? `${sample.table.schema_name}.` : ""}
              {sample?.table.name}
            </DialogTitle>
            <DialogDescription>{translate("host:m_4df3cf2218ca")}</DialogDescription>
          </DialogHeader>
          {preview.isLoading && <p role="status">{translate("host:m_2d1341db7717")}</p>}
          {preview.error && (
            <Alert variant="destructive">
              <AlertDescription>{preview.error.message}</AlertDescription>
            </Alert>
          )}
          {preview.data && !preview.isError && preview.data.sample_error && (
            <Alert variant="destructive">
              <AlertDescription>{preview.data.sample_error}</AlertDescription>
            </Alert>
          )}
          {preview.data && !preview.isError && !preview.data.columns?.length && (
            <p className="text-muted-foreground py-6 text-center text-sm">
              {translate("host:m_d807d36512d3")}
            </p>
          )}
          {preview.data && !preview.isError && !!preview.data.columns?.length && (
            <div className="max-h-[65dvh] overflow-auto rounded-md border">
              <Table>
                <TableCaption>{t("preview")}</TableCaption>
                <TableHeader>
                  <TableRow>
                    {(preview.data.columns ?? []).map((column) => (
                      <TableHead key={column.name}>
                        {localizedRecordField(column, "name", uiLocale)}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(preview.data.sample ?? []).map((row, index) => (
                    <TableRow key={index}>
                      {(preview.data?.columns ?? []).map((column) => (
                        <TableCell key={column.name}>
                          {row[column.name] === null ? "NULL" : String(row[column.name] ?? "")}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

type Ref = { schema_name?: string; name: string };





function RegisterConnection({
  initialConnectionId,
  initial,
  onSave,
  pending,
}: {
  initialConnectionId: string;

  initial: SpaceConnectionSummary | undefined;
  onSave: (id: string, scope: ConnectionScope) => Promise<void>;
  pending: boolean;
}) {
  const { locale: uiLocale } = useLocale();
  const sources = useConnections({ allSpaces: true });
  const [connectionId, setConnectionId] = useState(initialConnectionId);
  const [all, setAll] = useState(initial ? !!initial.all_tables : true);
  const [previewAll, setPreviewAll] = useState(initial ? !!initial.preview_all : true);
  const [excluded, setExcluded] = useState<Map<string, Ref>>(
    () => new Map((initial?.excluded ?? []).map((t) => [refKey(t), t])),
  );
  const [selected, setSelected] = useState<Map<string, ConnectionTableScope>>(
    () => new Map((initial?.tables ?? []).map((t) => [refKey(t), t])),
  );
  const schemas = useConnectionSchemas(connectionId || null);
  const [schema, setSchema] = useState<string | null>(null);
  const currentSchema = schema ?? schemas.data?.find((s) => s.is_default)?.name ?? "";
  const tables = useConnectionTables(connectionId || null, currentSchema);
  const [search, setSearch] = useState("");
  const filter = search.trim().toLocaleLowerCase();
  const listed = (tables.data ?? [])
    .map((t) => ({ schema_name: t.schema_name || currentSchema, name: t.name }))
    .filter((t) => !filter || t.name.toLocaleLowerCase().includes(filter));
  const error = sources.error ?? (all ? null : tables.error);
  const usable = (t: Ref) => (all ? !excluded.has(refKey(t)) : selected.has(refKey(t)));
  const setUsable = (items: Ref[], on: boolean) => {
    if (all)
      setExcluded((old) => {
        const next = new Map(old);
        for (const t of items) on ? next.delete(refKey(t)) : next.set(refKey(t), t);
        return next;
      });
    else
      setSelected((old) => {
        const next = new Map(old);
        for (const t of items)
          on
            ? next.set(refKey(t), next.get(refKey(t)) ?? { ...t, preview: false })
            : next.delete(refKey(t));
        return next;
      });
  };
  return (
    <div className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}
      <Select
        value={connectionId}
        onValueChange={(id) => {
          setConnectionId(id);
          setSchema(null);
          setExcluded(new Map());
          setSelected(new Map());
        }}
      >
        <SelectTrigger aria-label={translate("host:m_0cf2b4af8839")}>
          <SelectValue placeholder={translate("host:m_0cf2b4af8839")} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {sources.data
              ?.filter((row) => row.spec.enabled)
              .map((row) => (
                <SelectItem key={row.spec.id} value={row.spec.id}>
                  {localizedRecordField(row.spec, "name", uiLocale)}
                </SelectItem>
              ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {initialConnectionId &&
        sources.isSuccess &&
        !sources.data.some((row) => row.spec.id === initialConnectionId) && (
          <p className="text-muted-foreground text-sm">{t("connectionUnavailable")}</p>
        )}
      <RadioGroup
        value={all ? "all" : "selected"}
        onValueChange={(value) => setAll(value === "all")}
        className="gap-2"
      >
        <Label className="flex items-start gap-2 font-normal">
          <RadioGroupItem value="all" className="mt-0.5" />
          <span>
            <span className="text-sm font-medium">{translate("host:m_fbaa088adf81")}</span>
            <span className="text-muted-foreground block text-xs">
              {translate("host:m_6e92de94d5ce")}
            </span>
          </span>
        </Label>
        <Label className="flex items-center gap-2 font-normal">
          <RadioGroupItem value="selected" />
          <span className="text-sm font-medium">{translate("host:m_6b755a86a4bf")}</span>
        </Label>
      </RadioGroup>
      {all && (
        <Label className="flex items-center gap-2 text-sm font-normal">
          <Switch checked={previewAll} onCheckedChange={setPreviewAll} />
          {translate("host:m_31b4827684be")}
        </Label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={currentSchema} onValueChange={setSchema}>
          <SelectTrigger className="w-48" aria-label={translate("host:m_2c36f5c717fd")}>
            <SelectValue placeholder={translate("host:m_2c36f5c717fd")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {(schemas.data ?? []).map((item) => (
                <SelectItem key={item.name} value={item.name}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Input
          className="w-48"
          aria-label={translate("host:m_021291cea36f")}
          placeholder={translate("host:m_021291cea36f")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={!listed.length}
          onClick={() => setUsable(listed, !all)}
        >
          {all ? translate("host:m_98f9f067bb43") : translate("host:m_c980dcab6a41")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!listed.length}
          onClick={() => setUsable(listed, all)}
        >
          {all ? translate("host:m_dbeae289eb40") : translate("host:m_b77e5e1e0fd7")}
        </Button>
        <span className="text-muted-foreground ml-auto text-xs" role="status">
          {all
            ? translate("host:m_8a893f4de358", { v0: excluded.size })
            : translate("host:m_4bcfd1bd5f04", { v0: selected.size })}
        </span>
      </div>
      {connectionId && tables.isPending && <p role="status">{translate("host:m_a024059132f5")}</p>}
      <div className="max-h-80 overflow-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("tables")}</TableHead>
              {!all && <TableHead>{t("preview")}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {listed.map((table) => {
              const key = refKey(table);
              const picked = selected.get(key);
              return (
                <TableRow key={key}>
                  <TableCell>
                    <Label className="flex items-center gap-2 text-xs">
                      <Checkbox
                        checked={usable(table)}
                        onCheckedChange={(checked) => setUsable([table], checked === true)}
                      />
                      {table.schema_name ? `${table.schema_name}.` : ""}
                      {table.name}
                    </Label>
                  </TableCell>
                  {!all && (
                    <TableCell>
                      <Label className="flex items-center gap-2 text-xs">
                        <Checkbox
                          checked={picked?.preview ?? false}
                          disabled={!picked}
                          onCheckedChange={(checked) =>
                            setSelected((old) =>
                              picked
                                ? new Map(old).set(key, { ...picked, preview: checked === true })
                                : old,
                            )
                          }
                        />
                        {translate("host:m_e3e1299d9cf4")}
                      </Label>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <div className="flex justify-end border-t pt-3">
        <Button
          disabled={pending || !connectionId || (!all && !selected.size)}
          onClick={async () => {
            try {
              await onSave(
                connectionId,
                all
                  ? { all_tables: true, excluded: [...excluded.values()], preview: previewAll }
                  : { all_tables: false, tables: [...selected.values()] },
              );
            } catch {

            }
          }}
        >
          {all ? translate("host:m_a3030bf8f16d") : translate("host:m_e807947c7897")}
        </Button>
      </div>
    </div>
  );
}
