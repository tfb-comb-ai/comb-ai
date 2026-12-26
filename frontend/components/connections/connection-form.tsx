"use client";
import { useNewCode } from "@/lib/new-code";
import { CodeValue } from "@/components/code-value";
import { localizedRecordField } from "@/i18n/record-text";

import { CheckSteps } from "@/components/connections/check-steps";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useMemo, useState } from "react";
import { ChevronRight, ChevronsUpDown, KeyRound, PlugZap } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiError } from "@/lib/api";
import type {
  ConnectionCheck,
  ConnectionKindInfo,
  ConnectionSpec,
  SshTunnel,
} from "@/lib/contracts.gen";
import { useCheckDraftConnection } from "@/lib/hooks";
import {
  buildDsn,
  EMPTY_PARTS,
  parseDsn,
  pickableCredentials,
  secretName,
  secretRef,
  swapDriver,
} from "@/lib/dsn";
import type { DsnParts } from "@/lib/dsn";
import { useCreateCredential, useCredentials, useDuckdbFiles, useLicense } from "@/lib/hooks";
import { canOpenDirect } from "@/lib/license";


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














export function ConnectionForm({
  spec,
  isNew,
  kinds,
  onChange,
}: {
  spec: ConnectionSpec;

  isNew: boolean;
  kinds: ConnectionKindInfo[];
  onChange: (next: ConnectionSpec) => void;
}) {
  const { locale: uiLocale } = useLocale();


  const license = useLicense().data;

  const check = useCheckDraftConnection();
  const [result, setResult] = useState<ConnectionCheck | null>(null);
  const kind = useMemo(() => kinds.find((k) => k.kind === spec.kind), [kinds, spec.kind]);
  const isFile = spec.kind === "duckdb";
  const dbParam = kind?.database_param ?? "";

  const groups = useMemo(() => {
    const bucket = new Map<string, ConnectionKindInfo[]>();
    for (const k of kinds) {
      const label = k.category_label || translate("host:m_d2909f1647e7");
      bucket.set(label, [...(bucket.get(label) ?? []), k]);
    }
    return [...bucket.entries()];
  }, [kinds, uiLocale]);

  const [parts, setParts] = useState<DsnParts>(EMPTY_PARTS);
  const [mode, setMode] = useState<"form" | "raw">("form");
  const [ready, setReady] = useState(false);



  useEffect(() => {
    if (ready) return;
    setReady(true);
    if (!spec.dsn) {



      const seeded = {
        ...EMPTY_PARTS,
        port: String(kind?.default_port ?? ""),
        extra: kind?.default_params ?? "",
      };
      setParts(seeded);
      setMode("form");
      if (seeded.port) {
        onChange({ ...spec, dsn: buildDsn(kind?.driver ?? "", seeded, dbParam, isFile) });
      }
      return;
    }
    const parsed = parseDsn(spec.dsn, dbParam, isFile);
    setParts(parsed ?? EMPTY_PARTS);
    setMode(parsed ? "form" : "raw");
  }, [dbParam, isFile, kind, onChange, ready, spec]);


  const [modeOverride, setModeOverride] = useState<string | null>(null);
  const dbParamNow = modeOverride ?? dbParam;

  const emit = (next: DsnParts, overrideParam?: string) => {
    setParts(next);
    if (overrideParam !== undefined) setModeOverride(overrideParam);
    const param = overrideParam ?? dbParamNow;
    onChange({ ...spec, dsn: buildDsn(kind?.driver ?? "", next, param, isFile) });
  };

  const switchKind = (value: string) => {


    setResult(null);
    const target = kinds.find((k) => k.kind === value);
    const toFile = value === "duckdb";



    const nextParts: DsnParts =
      toFile !== isFile
        ? {
            ...EMPTY_PARTS,
            port: String(target?.default_port ?? ""),
            extra: target?.default_params ?? "",
          }
        : {
            ...parts,


            port:
              !parts.port || parts.port === String(kind?.default_port ?? "")
                ? String(target?.default_port ?? "")
                : parts.port,
            extra:
              !parts.extra || parts.extra === (kind?.default_params ?? "")
                ? (target?.default_params ?? "")
                : parts.extra,
          };
    setParts(nextParts);
    onChange({
      ...spec,
      kind: value as ConnectionSpec["kind"],


      direct_query: (spec.direct_query ?? false) && canOpenDirect(target, license),
      dsn:
        mode === "form"
          ? buildDsn(target?.driver ?? "", nextParts, target?.database_param ?? "", toFile)
          :


            toFile !== isFile
            ? ""
            : swapDriver(spec.dsn, target?.driver ?? ""),
    });
  };

  const switchMode = (value: string) => {
    if (value === "raw") {
      setMode("raw");
      return;
    }
    const parsed = parseDsn(spec.dsn, dbParamNow, isFile);
    if (!parsed) {
      toast.warning(translate("host:m_0e3889a41454"), {
        description: translate("host:m_126372489c9a"),
      });
      return;
    }
    setParts(parsed);
    setMode("form");
  };

  return (
    <FieldGroup>
      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor="c-kind">
            {" "}
            {translate("host:m_ba40014ff496")} <Req />
          </FieldLabel>
          <Select value={spec.kind} onValueChange={switchKind}>
            <SelectTrigger id="c-kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>


              {groups.map(([label, items]) => (
                <SelectGroup key={items.map((item) => item.kind).join("|")}>
                  <SelectLabel>{label}</SelectLabel>
                  {items.map((k) => (
                    <SelectItem key={k.kind} value={k.kind} disabled={!k.available}>
                      {localizedRecordField(k, "label", uiLocale)}
                      {k.available ? "" : translate("host:m_8a30babcf63f")}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>{translate("host:m_e66883ffd17e")}</FieldLabel>

          <CodeValue id="c-id" code={isNew ? "" : spec.code || spec.id} />
          <FieldDescription>{translate("host:m_5e9359056cd0")}</FieldDescription>
        </Field>
      </div>

      <Field>
        <FieldLabel htmlFor="c-name">
          {" "}
          {translate("host:m_d44e9b3d3b31")} <Req />
        </FieldLabel>
        <Input
          id="c-name"
          required
          className={REQUIRED_RING}
          placeholder={translate("host:m_c112bfd52e71")}
          value={spec.name}
          onChange={(e) => onChange({ ...spec, name: e.target.value })}
        />
      </Field>

      <Tabs value={mode} onValueChange={switchMode}>
        <TabsList>
          <TabsTrigger value="form">{translate("host:m_11e5bddff618")}</TabsTrigger>
          <TabsTrigger value="raw">{translate("host:m_d693ef37ab99")}</TabsTrigger>
        </TabsList>
      </Tabs>

      {mode === "raw" ? (
        <Field>
          <FieldLabel htmlFor="c-dsn">
            {" "}
            {translate("host:m_2d379606bb96")} <Req />
          </FieldLabel>
          <Input
            id="c-dsn"
            required
            className={`figure ${REQUIRED_RING}`}
            placeholder={kind?.dsn_example}
            value={spec.dsn}
            onChange={(e) => onChange({ ...spec, dsn: e.target.value })}
          />
          <FieldDescription>
            {" "}
            {translate("host:m_436a51d9d408")} {translate("host:m_99cdde58b9b7")}
            {translate("host:m_a6fd39279256")}{" "}
          </FieldDescription>
        </Field>
      ) : isFile ? (
        <DuckdbFile value={parts.database} onPick={(f) => emit({ ...parts, database: f })} />
      ) : (
        <>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field>
              <FieldLabel htmlFor="c-host">
                {" "}
                {translate("host:m_e87d9f23a3f5")} <Req />
              </FieldLabel>
              <Input
                id="c-host"
                required
                className={`figure ${REQUIRED_RING}`}
                placeholder="10.96.0.20"
                value={parts.host}
                onChange={(e) => emit({ ...parts, host: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="c-port">{translate("host:m_e71ac32b544b")}</FieldLabel>
              <Input
                id="c-port"
                className="figure"
                inputMode="numeric"
                placeholder={String(kind?.default_port ?? "")}
                value={parts.port}
                onChange={(e) => emit({ ...parts, port: e.target.value.replace(/\D/g, "") })}
              />
            </Field>
          </div>

          {(kind?.connection_modes ?? []).length > 1 ? (
            <Field>
              <FieldLabel htmlFor="c-mode">{translate("host:m_485a26050ce5")}</FieldLabel>


              <Select
                value={dbParam ? "service_name" : "sid"}
                onValueChange={(v) => emit(parts, v === "service_name" ? "service_name" : "")}
              >
                <SelectTrigger id="c-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="service_name">{translate("host:m_6edb2f3daf7e")}</SelectItem>
                  <SelectItem value="sid">SID</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          ) : null}

          <DatabasePicker
            label={
              dbParam
                ? translate("host:m_b68bf34986b6")
                : (kind?.database_label ?? translate("host:m_263200d7d529"))
            }
            value={parts.database}

            options={result?.ok ? (result.databases ?? []) : []}
            onChange={(v) => emit({ ...parts, database: v })}
          />

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="c-user">
                {" "}
                {translate("host:m_1a3f0617d6de")} <Req />
              </FieldLabel>
              <Input
                id="c-user"
                required
                className={`figure ${REQUIRED_RING}`}
                value={parts.username}
                onChange={(e) => emit({ ...parts, username: e.target.value })}
              />
            </Field>
            <SecretPicker
              value={parts.secret}
              spaceId={spec.space_id}
              onPick={(ref) => emit({ ...parts, secret: ref })}
            />
          </div>

          <Field>
            <FieldLabel htmlFor="c-extra">{translate("host:m_f04c91a6bc3a")}</FieldLabel>
            <Input
              id="c-extra"
              className="figure"
              placeholder="sslmode=require"
              value={parts.extra}
              onChange={(e) => emit({ ...parts, extra: e.target.value })}
            />
            <FieldDescription>{translate("host:m_e48c5baa374b")}</FieldDescription>
          </Field>
        </>
      )}

      {mode === "form" && spec.dsn ? (
        <div className="bg-muted/40 rounded-sm border px-2 py-1.5">
          <p className="text-muted-foreground mb-0.5 text-[11px]">
            {translate("host:m_4090e8fc726d")}
          </p>
          <p className="figure text-foreground/80 text-[11px] break-all">{spec.dsn}</p>
        </div>
      ) : null}

      {kind?.supports_ssh ? (
        <SshSection
          value={spec.ssh ?? null}
          spaceId={spec.space_id}


          onChange={(ssh) =>
            onChange({ ...spec, ssh, direct_query: ssh?.enabled ? false : spec.direct_query })
          }
        />
      ) : null}

      <Collapsible>
        <CollapsibleTrigger className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs">
          <ChevronRight className="size-3.5 transition-transform data-[state=open]:rotate-90" />{" "}
          {translate("host:m_d6e61888b078")}{" "}
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <Field>
            <FieldLabel htmlFor="c-timeout">{translate("host:m_6a24b5243a0a")}</FieldLabel>
            <Input
              id="c-timeout"
              className="figure"
              inputMode="numeric"
              value={String(spec.query_timeout ?? 30)}
              onChange={(e) =>
                onChange({ ...spec, query_timeout: Number(e.target.value.replace(/\D/g, "")) || 1 })
              }
            />
            <FieldDescription> {translate("host:m_14f06635dba6")} </FieldDescription>
          </Field>
        </CollapsibleContent>
      </Collapsible>

      {kind?.has_schema ? (
        <Field>
          <FieldLabel htmlFor="c-schema">{translate("host:m_7b43bd9821ec")}</FieldLabel>
          <Input
            id="c-schema"
            className="figure"
            placeholder={kind?.schema_hint || "public"}
            value={spec.default_schema}
            onChange={(e) => onChange({ ...spec, default_schema: e.target.value })}
          />
          <FieldDescription>{translate("host:m_d59b669f12fe")}</FieldDescription>
        </Field>
      ) : null}

      <Field orientation="horizontal">
        <FieldLabel htmlFor="c-write">{translate("host:m_c5ba2df3a6fb")}</FieldLabel>
        <Switch
          id="c-write"
          checked={!spec.read_only}
          onCheckedChange={(v) => onChange({ ...spec, read_only: !v })}
        />
      </Field>
      <FieldDescription> {translate("host:m_4f9c29467918")} </FieldDescription>

      {kind?.supports_direct_query &&
      !spec.ssh?.enabled &&
      (canOpenDirect(kind, license) || spec.direct_query) ? (
        <>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="c-direct">{translate("host:m_6d7799e7da56")}</FieldLabel>
            <Switch
              id="c-direct"
              checked={spec.direct_query ?? false}
              onCheckedChange={(v) => onChange({ ...spec, direct_query: v })}
            />
          </Field>
          <FieldDescription>{translate("host:m_a6c6e2d99ba4")}</FieldDescription>
          <FieldDescription>{translate("host:m_c4693fd4e912")}</FieldDescription>
        </>
      ) : null}
      {kind?.supports_direct_query && !spec.ssh?.enabled && !canOpenDirect(kind, license) ? (
        <FieldDescription>
          {translate("host:m_cc2017b366d1", {
            v0: localizedRecordField(kind, "label", uiLocale),
            v1: new Intl.ListFormat(uiLocale, { type: "conjunction" }).format(
              kinds
                .filter((k) => k.supports_direct_query && !k.direct_query_feature)
                .map((k) => localizedRecordField(k, "label", uiLocale)),
            ),
          })}
        </FieldDescription>
      ) : null}



      <div className="flex items-center gap-2 border-t pt-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={check.isPending || !spec.dsn.trim()}
          onClick={() => {
            setResult(null);


            check.mutate(
              {
                ...spec,
                name: spec.name.trim() || translate("host:m_67bee6acfc3c"),
              },
              {
                onSuccess: setResult,
                onError: (error) =>
                  setResult({
                    ok: false,
                    message:
                      error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
                    elapsed_ms: 0,
                  }),
              },
            );
          }}
        >
          {check.isPending ? <Spinner /> : <PlugZap />} {translate("host:m_0a98a48eaaac")}{" "}
        </Button>
        {result ? (
          <span className={result.ok ? "text-success text-xs" : "text-destructive text-xs"}>
            {result.ok
              ? translate("host:m_6f1c999999e1", {
                  v0: result.elapsed_ms,
                  v1: result.server_version ? ` · ${result.server_version.slice(0, 48)}` : "",
                })
              :
                result.steps?.length
                ? translate("common:connectionCheck.failed")
                : result.message}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">
            {" "}
            {translate("host:m_f0658daaaa9f")}{" "}
          </span>
        )}
      </div>
      {result?.steps?.length ? <CheckSteps steps={result.steps} /> : null}
    </FieldGroup>
  );
}









function DatabasePicker({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(false);
  return (
    <Field>
      <FieldLabel htmlFor="c-db">
        {label} <Req />
      </FieldLabel>
      <div className="flex gap-1.5">
        <Input
          id="c-db"
          required
          className={`figure ${REQUIRED_RING}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={translate("host:m_49b8cc3fac19")}
              disabled={options.length === 0}
              title={options.length === 0 ? translate("host:m_bbdb73812201") : ""}
            >
              <ChevronsUpDown />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 p-0">
            <Command>
              <CommandInput placeholder={translate("host:m_f393f78539b1")} />
              <CommandList>
                <CommandEmpty>{translate("host:m_6c78db091f6a")}</CommandEmpty>
                {options.map((db) => (
                  <CommandItem
                    key={db}
                    value={db}
                    className="figure"
                    onSelect={() => {
                      onChange(db);
                      setOpen(false);
                    }}
                  >
                    {db}
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
    </Field>
  );
}








function DuckdbFile({ value, onPick }: { value: string; onPick: (file: string) => void }) {
  const { locale: uiLocale } = useLocale();

  const files = useDuckdbFiles(true);
  const list = files.data ?? [];
  return (
    <Field>
      <FieldLabel htmlFor="c-file">
        {" "}
        {translate("host:m_39932f24fe11")} <Req />
      </FieldLabel>
      {list.length === 0 ? (
        <FieldDescription>
          {" "}
          {translate("host:m_5d8c5f9d4257")}
          <strong>{translate("host:m_e9f56c9c065d")}</strong>{" "}
          {translate("host:m_80c4688ffec9")}{" "}
        </FieldDescription>
      ) : (
        <Select value={value} onValueChange={onPick}>
          <SelectTrigger id="c-file">
            <SelectValue placeholder={translate("host:m_5a4498c36c81")} />
          </SelectTrigger>
          <SelectContent>
            {list.map((f) => (
              <SelectItem key={f} value={f} className="figure">
                {f}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}








function SecretPicker({
  value,
  onPick,
  label = translate("host:m_f265a7b34089"),
  id = "c-secret",
  multiline = false,
  spaceId,
}: {
  value: string;
  onPick: (ref: string) => void;

  spaceId?: string | null;
  label?: string;
  id?: string;

  multiline?: boolean;
}) {
  const { locale: uiLocale } = useLocale();


  const credentials = useCredentials({ allSpaces: true });
  const createCredential = useCreateCredential();
  const newCode = useNewCode("credential");
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");

  const current = secretName(value);

  const create = () => {
    if (!name.trim() || !secret || creating) return;
    setCreating(true);
    void newCode
      .create(name, spaceId, (code) =>
        createCredential.mutateAsync({
          code,
          name: name.trim(),
          secret,
          description: multiline
            ? translate("host:m_2637e8166d92")
            : translate("host:m_ac093b365606"),
          kind: multiline ? "other" : "password",
          space_id: spaceId ?? null,
        }),
      )
      .then((created) => {
        onPick(secretRef(created.code));
        setAdding(false);
        setName("");
        setSecret("");
        toast.success(translate("host:m_c54801addd71", { v0: created.name || created.code }));
      })
      .catch((error: unknown) =>
        toast.error(translate("host:m_24dd7a48f2d1"), {
          description: error instanceof Error ? error.message : translate("host:m_4af4331eb2a6"),
        }),
      )
      .finally(() => setCreating(false));
  };

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {adding ? (
        <div className="space-y-1.5">
          <Input
            placeholder={translate("host:m_a8e7ecd88d36")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {multiline ? (



            <Textarea
              className="figure h-32 resize-y text-[11px]"
              placeholder={"-----BEGIN OPENSSH PRIVATE KEY-----\n…"}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          ) : (
            <Input
              type="password"
              placeholder={translate("host:m_f265a7b34089")}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          )}


          <div className="flex gap-1.5">
            <Button type="button" size="sm" onClick={create} disabled={creating}>
              {" "}
              {translate("host:m_3acc7d29de78")}{" "}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-1.5">


          <Select value={current} onValueChange={(v) => v && onPick(secretRef(v))}>
            <SelectTrigger id={id} className="min-w-0 flex-1">
              <SelectValue placeholder={translate("host:m_be2b74d82717")} />
            </SelectTrigger>
            <SelectContent>
              {pickableCredentials(credentials.data ?? [], spaceId).map((c) => (
                <SelectItem key={c.id} value={c.code} className="figure">
                  <KeyRound className="text-muted-foreground size-3.5" />
                  {c.code}
                  {c.name && c.name !== c.code ? (
                    <span className="text-muted-foreground font-sans text-xs">
                      {" "}
                      · {localizedRecordField(c, "name", uiLocale)}
                    </span>
                  ) : null}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={translate("host:m_9ef774b3220d")}
            onClick={() => setAdding(true)}
          >
            <Plus />
          </Button>
        </div>
      )}
      {!adding && !current && value ? (
        <FieldDescription className="text-destructive">
          {" "}
          {translate("host:m_5d42742650bc")}{" "}
        </FieldDescription>
      ) : null}
    </Field>
  );
}









function SshSection({
  value,
  onChange,
  spaceId,
}: {
  value: SshTunnel | null;
  onChange: (ssh: SshTunnel | null) => void;
  spaceId?: string | null;
}) {
  const { locale: uiLocale } = useLocale();

  const ssh: SshTunnel = value ?? {
    enabled: false,
    host: "",
    port: 22,
    username: "",
    auth: "password",
    secret: "",
    key_passphrase: "",
  };
  const set = (patch: Partial<SshTunnel>) => onChange({ ...ssh, ...patch });

  return (
    <div className="space-y-3 rounded-sm border p-3">
      <Field orientation="horizontal">
        <FieldLabel htmlFor="c-ssh">{translate("host:m_9102189fdf02")}</FieldLabel>
        <Switch
          id="c-ssh"
          checked={ssh.enabled ?? false}
          onCheckedChange={(v) => set({ enabled: v })}
        />
      </Field>
      {ssh.enabled ? (
        <>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field>
              <FieldLabel htmlFor="c-ssh-host">
                {" "}
                {translate("host:m_6aadf7bd6794")} <Req />
              </FieldLabel>
              <Input
                id="c-ssh-host"
                required
                className={`figure ${REQUIRED_RING}`}
                placeholder="bastion.corp"
                value={ssh.host ?? ""}
                onChange={(e) => set({ host: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="c-ssh-port">{translate("host:m_e71ac32b544b")}</FieldLabel>
              <Input
                id="c-ssh-port"
                className="figure"
                inputMode="numeric"
                value={String(ssh.port ?? 22)}
                onChange={(e) => set({ port: Number(e.target.value.replace(/\D/g, "")) || 22 })}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="c-ssh-user">
                {" "}
                {translate("host:m_1a3f0617d6de")} <Req />
              </FieldLabel>
              <Input
                id="c-ssh-user"
                required
                className={`figure ${REQUIRED_RING}`}
                value={ssh.username ?? ""}
                onChange={(e) => set({ username: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="c-ssh-auth">{translate("host:m_d1ff8f98bc3f")}</FieldLabel>
              <Select
                value={ssh.auth ?? "password"}
                onValueChange={(v) => set({ auth: v as SshTunnel["auth"], secret: "" })}
              >
                <SelectTrigger id="c-ssh-auth">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="password">{translate("host:m_f265a7b34089")}</SelectItem>
                  <SelectItem value="key">{translate("host:m_3ffe935f9d0f")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <SecretPicker
            label={
              ssh.auth === "key"
                ? translate("host:m_3ffe935f9d0f")
                : translate("host:m_18eb273c0e88")
            }
            id="c-ssh-secret"
            multiline={ssh.auth === "key"}
            spaceId={spaceId}
            value={ssh.secret ?? ""}
            onPick={(ref) => set({ secret: ref })}
          />
          {ssh.auth === "key" ? (
            <SecretPicker
              label={translate("host:m_45d926acffe4")}
              id="c-ssh-passphrase"
              spaceId={spaceId}
              value={ssh.key_passphrase ?? ""}
              onPick={(ref) => set({ key_passphrase: ref })}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
