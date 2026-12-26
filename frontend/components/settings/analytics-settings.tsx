"use client";





import { Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { AnalyticsSave } from "@/lib/contracts.gen";
import { useAnalyticsSettings, useSaveAnalyticsSettings } from "@/lib/hooks";

const CUSTOM_MAX = 20_000;
const HTTPS = { re: /^https:\/\/[^\s/]+\S*$/, hint: () => translate("host:m_1319b860a383") };

type ToolKey = "cnzz" | "baidu" | "ga4" | "umami" | "plausible";
type FieldSpec = {
  name: string;
  label: () => string;
  placeholder: string;
  re: RegExp;
  hint: () => string;
};

const TOOLS: { key: ToolKey; title: () => string; help: () => string; fields: FieldSpec[] }[] = [
  {
    key: "cnzz",
    title: () => translate("host:m_8aa7b359dab8"),
    help: () => translate("host:m_a6a497a6540a"),
    fields: [
      {
        name: "site_id",
        label: () => translate("host:m_7b9e8643784b"),
        placeholder: "1281518142",
        re: /^\d{1,20}$/,
        hint: () => translate("host:m_a584c73fd0e6"),
      },
    ],
  },
  {
    key: "baidu",
    title: () => translate("host:m_a84297ba9935"),
    help: () => translate("host:m_5a173ba23de3"),
    fields: [
      {
        name: "site_id",
        label: () => translate("host:m_9c40bfabd7ef"),
        placeholder: "0123456789abcdef0123456789abcdef",
        re: /^[0-9a-f]{32}$/,
        hint: () => translate("host:m_55cb1f4dc826"),
      },
    ],
  },
  {
    key: "ga4",
    title: () => "Google Analytics 4",
    help: () => translate("host:m_6f8d9db805dd"),
    fields: [
      {
        name: "measurement_id",
        label: () => translate("host:m_b6e93edc9a84"),
        placeholder: "G-XXXXXXXXXX",
        re: /^G-[A-Z0-9]{4,20}$/,
        hint: () => translate("host:m_fb76f068f4de"),
      },
    ],
  },
  {
    key: "umami",
    title: () => translate("host:m_9966f803fcdb"),
    help: () => translate("host:m_f57141cba604"),
    fields: [
      {
        name: "website_id",
        label: () => translate("host:m_a6ae12c36dc3"),
        placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
        re: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        hint: () => translate("host:m_1b935937c184"),
      },
      {
        name: "script_url",
        label: () => translate("host:m_165e83b4dfcc"),
        placeholder: "https://umami.example.com/script.js",
        ...HTTPS,
      },
    ],
  },
  {
    key: "plausible",
    title: () => translate("host:m_94dc9d0edeb5"),
    help: () => translate("host:m_121fe679ede2"),
    fields: [
      {
        name: "domain",
        label: () => translate("host:m_1b0bd09c7cc4"),
        placeholder: "bi.example.com",
        re: /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9-]+)+$/,
        hint: () => translate("host:m_6a328c834550"),
      },
      {
        name: "script_url",
        label: () => translate("host:m_165e83b4dfcc"),
        placeholder: "https://plausible.example.com/js/script.manual.js",
        ...HTTPS,
      },
    ],
  },
];

type Draft = Required<Pick<AnalyticsSave, "enabled" | ToolKey | "custom" | "exclude_paths">>;

function fieldError(enabled: boolean, value: string, spec: FieldSpec): string | null {
  if (!value) return enabled ? translate("host:m_62af3f6d2c85") : null;
  return spec.re.test(value) ? null : spec.hint();
}

export function AnalyticsSettings() {
  useLocale();
  const q = useAnalyticsSettings();
  const save = useSaveAnalyticsSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [excludeText, setExcludeText] = useState<string | null>(null);
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  if (q.error) return null;

  const base: Draft = {
    enabled: q.data.enabled ?? false,
    cnzz: q.data.cnzz ?? {},
    baidu: q.data.baidu ?? {},
    ga4: q.data.ga4 ?? {},
    umami: q.data.umami ?? {},
    plausible: q.data.plausible ?? {},
    custom: q.data.custom ?? {},
    exclude_paths: q.data.exclude_paths ?? [],
  };
  const cur = draft ?? base;
  const excludes = excludeText ?? cur.exclude_paths.join("\n");
  const patch = (next: Partial<Draft>) => setDraft({ ...cur, ...next });
  const value = (key: ToolKey, name: string) =>
    String((cur[key] as Record<string, unknown>)[name] ?? "");

  const errors = TOOLS.some((tool) =>
    tool.fields.some((f) => fieldError(!!cur[tool.key].enabled, value(tool.key, f.name), f)),
  );
  const customLen = (cur.custom.head ?? "").length;
  const customBad = customLen > CUSTOM_MAX || (!!cur.custom.enabled && customLen === 0);

  const submit = () =>
    save.mutate(
      {
        ...cur,
        exclude_paths: excludes
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      },
      {
        onSuccess: () => {
          setDraft(null);
          setExcludeText(null);
          toast.success(translate("host:m_e83713c01ee3"));
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <div className="flex flex-col gap-4" data-slot="analytics-settings">
      <PageHeader
        title={translate("host:m_3943942fd1d2")}
        description={translate("host:m_25de779ae271")}
        actions={
          <Button size="sm" onClick={submit} disabled={save.isPending || errors || customBad}>
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
        }
      />

      <Card>
        <CardContent>
          <Field orientation="horizontal">
            <Switch
              id="analytics-enabled"
              checked={cur.enabled}
              onCheckedChange={(checked) => patch({ enabled: checked })}
            />
            <FieldLabel htmlFor="analytics-enabled">{translate("host:m_3f59dea57100")}</FieldLabel>
          </Field>
          <FieldDescription className="mt-2">{translate("host:m_7ec56ce1d83b")}</FieldDescription>
        </CardContent>
      </Card>

      {TOOLS.map((tool) => {
        const enabled = !!cur[tool.key].enabled;
        return (
          <Card key={tool.key} data-tool={tool.key}>
            <CardHeader>
              <div className="flex items-center justify-between gap-4">
                <CardTitle>{tool.title()}</CardTitle>
                <Switch
                  aria-label={tool.title()}
                  checked={enabled}
                  onCheckedChange={(checked) =>
                    patch({ [tool.key]: { ...cur[tool.key], enabled: checked } })
                  }
                />
              </div>
              <CardDescription>{tool.help()}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {tool.fields.map((f) => {
                const id = `analytics-${tool.key}-${f.name}`;
                const v = value(tool.key, f.name);
                const err = fieldError(enabled, v, f);
                return (
                  <Field key={f.name} data-invalid={err ? true : undefined}>
                    <FieldLabel htmlFor={id}>{f.label()}</FieldLabel>
                    <Input
                      id={id}
                      value={v}
                      placeholder={f.placeholder}
                      aria-invalid={err ? true : undefined}
                      onChange={(e) =>
                        patch({ [tool.key]: { ...cur[tool.key], [f.name]: e.target.value.trim() } })
                      }
                    />
                    {err ? <FieldError>{err}</FieldError> : null}
                  </Field>
                );
              })}
            </CardContent>
          </Card>
        );
      })}

      <Card data-tool="custom">
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <CardTitle>{translate("host:m_e031d094289c")}</CardTitle>
            <Switch
              aria-label={translate("host:m_e031d094289c")}
              checked={!!cur.custom.enabled}
              onCheckedChange={(checked) => patch({ custom: { ...cur.custom, enabled: checked } })}
            />
          </div>
          <CardDescription>{translate("host:m_1baea5428306")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Alert variant="destructive">
            <AlertTitle>{translate("host:m_201b54b3639a")}</AlertTitle>
            <AlertDescription>{translate("host:m_b8fe88796c0b")}</AlertDescription>
          </Alert>
          <Field data-invalid={customBad || undefined}>
            <Textarea
              aria-label={translate("host:m_e031d094289c")}
              className="min-h-32 font-mono text-xs"
              value={cur.custom.head ?? ""}
              placeholder={'<script src="https://…"></script>'}
              onChange={(e) => patch({ custom: { ...cur.custom, head: e.target.value } })}
            />
            {customBad ? (
              <FieldError>
                {customLen === 0
                  ? translate("host:m_62af3f6d2c85")
                  : translate("host:m_a9a5ee2494de")}
              </FieldError>
            ) : (
              <FieldDescription className="figure">
                {customLen} / {CUSTOM_MAX}
              </FieldDescription>
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{translate("host:m_826106d52e36")}</CardTitle>
          <CardDescription>{translate("host:m_fe0742da6af1")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            aria-label={translate("host:m_826106d52e36")}
            className="min-h-24 font-mono text-xs"
            value={excludes}
            onChange={(e) => setExcludeText(e.target.value)}
          />
        </CardContent>
      </Card>
    </div>
  );
}
