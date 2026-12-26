"use client";

import { Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Switch } from "@/components/ui/switch";
import { translate } from "@/i18n/runtime";
import { useAiSettings, useSaveAiSettings, useTestContentGuard } from "@/lib/ai-hooks";
import type {
  AiContentGuard,
  AiContentGuardSave,
  AiContentGuardTestItem,
} from "@/lib/contracts.gen";


const REGIONS = [
  "ap-beijing",
  "ap-chengdu",
  "ap-chongqing",
  "ap-guangzhou",
  "ap-hongkong",
  "ap-jakarta",
  "ap-nanjing",
  "ap-shanghai",
  "ap-singapore",
  "eu-frankfurt",
] as const;

type Form = Required<Omit<AiContentGuard, "secret_key_set">> & { secret_key: string };

const toForm = (g: AiContentGuard | undefined): Form => ({
  enabled: g?.enabled ?? false,
  secret_id: g?.secret_id ?? "",
  secret_key: "",
  region: g?.region ?? "ap-guangzhou",
  service_id: g?.service_id ?? "",
  instance_id: g?.instance_id ?? "",
  inbound: g?.inbound ?? true,
  outbound: g?.outbound ?? true,
  on_error: g?.on_error ?? "allow",
  timeout_seconds: g?.timeout_seconds ?? 3,
  stream_step: g?.stream_step ?? 1000,
});


export function ContentGuardCard() {
  const settings = useAiSettings();
  const save = useSaveAiSettings();
  const test = useTestContentGuard();
  const [form, setForm] = useState<Form>(() => toForm(undefined));
  const [results, setResults] = useState<AiContentGuardTestItem[] | null>(null);
  useEffect(() => {
    if (settings.data) setForm(toForm(settings.data.content_guard));
  }, [settings.data]);
  if (settings.isPending) return <Skeleton className="h-40 w-full" />;
  const keySet = settings.data?.content_guard?.secret_key_set ?? false;
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const payload = (): AiContentGuardSave => ({
    ...form,
    secret_key: form.secret_key || null,
    timeout_seconds: Number(form.timeout_seconds),
    stream_step: Number(form.stream_step),
  });
  const submit = () =>
    save.mutate(
      { content_guard: payload() },
      {
        onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
        onError: (e) => toast.error(e.message),
      },
    );
  const runTest = () =>
    test.mutate(payload(), {
      onSuccess: setResults,
      onError: (e) => {
        setResults(null);
        toast.error(e.message);
      },
    });
  const text = (id: keyof Form, label: string, type = "text") => (
    <Field>
      <FieldLabel htmlFor={`guard-${id}`}>{label}</FieldLabel>
      <Input
        id={`guard-${id}`}
        type={type}
        autoComplete="off"
        value={String(form[id])}
        placeholder={id === "secret_key" && keySet ? translate("host:m_d004ebdfe1cf") : undefined}
        onChange={(e) => set(id, e.target.value as never)}
      />
    </Field>
  );
  const toggle = (id: "enabled" | "inbound" | "outbound", label: string) => (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={`guard-${id}`} className="text-sm">
        {label}
      </label>
      <Switch id={`guard-${id}`} checked={form[id]} onCheckedChange={(on) => set(id, on)} />
    </div>
  );
  const timeout = Number(form.timeout_seconds);
  const step = Number(form.stream_step);
  const valid =
    Number.isFinite(timeout) &&
    timeout >= 0.5 &&
    timeout <= 30 &&
    Number.isInteger(step) &&
    step >= 200 &&
    step <= 6000;
  return (
    <Card data-slot="content-guard">
      <CardHeader>
        <CardTitle>{translate("host:m_a7471480181c")}</CardTitle>
        <p className="text-muted-foreground text-sm">{translate("host:m_dba5d6a0b59f")}</p>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {toggle("enabled", translate("host:m_37f511230294"))}
          <div className="grid gap-4 sm:grid-cols-2">
            {text("secret_id", "SecretId")}
            {text("secret_key", "SecretKey", "password")}
            {text("service_id", "ServiceId")}
            {text("instance_id", "InstanceId")}
            <Field>
              <FieldLabel htmlFor="guard-region">{translate("host:m_cc8cc0fd15cf")}</FieldLabel>
              <Select value={form.region} onValueChange={(v) => set("region", v as Form["region"])}>
                <SelectTrigger id="guard-region" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REGIONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="guard-on-error">{translate("host:m_c27d7cce2c52")}</FieldLabel>
              <Select
                value={form.on_error}
                onValueChange={(v) => set("on_error", v as Form["on_error"])}
              >
                <SelectTrigger id="guard-on-error" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="allow">{translate("host:m_561817f02529")}</SelectItem>
                  <SelectItem value="block">{translate("host:m_bf33347e3c85")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="guard-timeout">{translate("host:m_e814e078437b")}</FieldLabel>
              <Input
                id="guard-timeout"
                inputMode="decimal"
                value={String(form.timeout_seconds)}
                onChange={(e) => set("timeout_seconds", e.target.value as never)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="guard-stream-step">
                {translate("host:m_1c8def867cf3")}
              </FieldLabel>
              <Input
                id="guard-stream-step"
                inputMode="numeric"
                value={String(form.stream_step)}
                onChange={(e) => set("stream_step", e.target.value as never)}
              />
              <FieldDescription>{translate("host:m_169e79dfcd52")}</FieldDescription>
            </Field>
          </div>
          {toggle("inbound", translate("host:m_f87bc7de7d88"))}
          {toggle("outbound", translate("host:m_b882f9f602af"))}
          <div className="flex flex-wrap gap-2">
            <Button onClick={submit} disabled={save.isPending || !valid}>
              <Save /> {translate("host:m_a3030bf8f16d")}
            </Button>
            <Button variant="outline" onClick={runTest} disabled={test.isPending || !valid}>
              {translate("host:m_6aa8f49cc992")}
            </Button>
          </div>
          {results ? (
            <ul className="space-y-1 text-sm" data-slot="content-guard-results">
              {results.map((r) => (
                <li key={r.sample} data-sample={r.sample} data-action={r.action}>
                  <span className="font-medium">
                    {r.sample === "normal"
                      ? translate("host:m_24197038ca3c")
                      : translate("host:m_382fdf0e5e99")}
                  </span>
                  {": "}
                  {!r.ok ? (
                    <span className="text-destructive">
                      {translate("host:m_f190fa446150")} {r.message}
                    </span>
                  ) : r.action ? (
                    <code>
                      {r.action}
                      {r.rule_name ? ` · ${r.rule_name}` : ""}
                    </code>
                  ) : (
                    translate("host:m_1e9f2561b7cf")
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
