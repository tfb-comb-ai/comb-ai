"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useDeleteAsset } from "@/components/recycle/provider";
import { useMemo, useRef, useState } from "react";
import { CircleAlert, Play, Plug, TriangleAlert } from "lucide-react";
import { Plus, RefreshCw, Trash2, Upload } from "@/components/icons/animated";
import { toast } from "sonner";

import { NodeCatalogSection } from "@/components/admin/node-catalog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  useCapabilities,
  useCapability,
  useCapabilityHealth,
  useCapabilityUsages,
  useCapabilityVersions,
  useCreateCapability,
  useRefreshCapability,
  useTryTool,
  useUploadPlugin,
} from "@/lib/hooks";
import type { CapabilityDraft, ProviderSource, ToolSpec } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { cn } from "@/lib/utils";

type Kind = CapabilityDraft["kind"];

const KINDS: { value: Kind; label: string; hint: string }[] = [
  {
    value: "openapi",
    get label() {
      return translate("host:m_e6e93cb01691");
    },
    get hint() {
      return translate("host:m_e26c2081ab23");
    },
  },
  {
    value: "mcp",
    get label() {
      return translate("host:m_a203f86cf6a6");
    },
    get hint() {
      return translate("host:m_d20a3160838d");
    },
  },
  {
    value: "difypkg",
    get label() {
      return translate("host:m_58cd6144673c");
    },
    get hint() {
      return translate("host:m_46d39bcae08b");
    },
  },
];

const KIND_LABEL: Record<string, string> = Object.fromEntries(
  KINDS.map((item) => [item.value, item.label]),
);

const SAMPLE_OPENAPI = `openapi: 3.0.0
info: { title: 业务上游, version: "1" }
servers:
  - url: https://api.example.com
paths:
  /positions:
    get:
      operationId: listPositions
      summary: 列出持仓
      parameters:
        - { name: period, in: query, required: true, schema: { type: string } }
      responses:
        "200":
          content:
            application/json:
              schema:
                type: object
                properties:
                  rows:
                    type: array
                    items:
                      type: object
                      properties:
                        entity_id: { type: string }
                        amount: { type: string }
`;

function emptyDraft(kind: Kind): CapabilityDraft {
  return {
    kind,
    label: "",
    description: "",
    icon: "",
    enabled: true,
    source: { schema_text: "", base_url: "", server_url: "", package_digest: "", package_name: "" },
    credentials: {},
    timeout_seconds: 60,
    memory_mb: 512,
  };
}








export default function CapabilitiesPage() {
  const { locale: uiLocale } = useLocale();

  const deleteAsset = useDeleteAsset();
  const list = useCapabilities();
  const health = useCapabilityHealth();
  const [picked, setPicked] = useState<string | null>(null);
  const [creating, setCreating] = useState<Kind | null>(null);

  const detail = useCapability(creating ? null : picked);
  const versions = useCapabilityVersions(creating ? null : picked);
  const usages = useCapabilityUsages(creating ? null : picked);

  const create = useCreateCapability();
  const refresh = useRefreshCapability();

  const items = list.data ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-4">
      <NodeCatalogSection />
      <div className="flex min-h-0 flex-1 gap-4">
        <aside className="flex w-72 shrink-0 flex-col gap-3">
          <div className="flex items-center justify-between">
            <h1 className="text-sm font-medium">{translate("host:m_565099cd3178")}</h1>
            <Select
              value=""
              onValueChange={(value) => {
                setPicked(null);
                setCreating(value as Kind);
              }}
            >
              <SelectTrigger className="h-8 w-auto gap-1 border-dashed px-2 text-xs">
                <Plus className="size-3.5" /> {translate("host:m_0006d696d8e1")}{" "}
              </SelectTrigger>
              <SelectContent align="end">
                {KINDS.map((kind) => (
                  <SelectItem key={kind.value} value={kind.value}>
                    {localizedRecordField(kind, "label", uiLocale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {health.data && !health.data.ok ? (
            <Card className="border-warning/30 bg-warning/10 gap-2 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-medium">
                <TriangleAlert className="size-3.5" /> {translate("host:m_2d75a2702d3e")}{" "}
              </div>
              <p className="text-muted-foreground">{health.data.reason}</p>
              <p className="text-muted-foreground"> {translate("host:m_caa5b9a79b57")} </p>
            </Card>
          ) : null}

          <div className="min-h-0 flex-1 space-y-1 overflow-auto">
            {list.isLoading ? <Skeleton className="h-24 w-full" /> : null}
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setCreating(null);
                  setPicked(item.id);
                }}
                className={cn(
                  "w-full rounded-md border px-3 py-2 text-left text-sm transition-colors",
                  picked === item.id && !creating
                    ? "border-primary/60 bg-accent"
                    : "hover:bg-accent/60 border-transparent",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {localizedRecordField(item, "label", uiLocale)}
                  </span>
                  {!item.enabled ? (
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {" "}
                      {translate("host:m_4e6fd0e28c55")}{" "}
                    </Badge>
                  ) : null}
                </div>
                <div className="text-muted-foreground mt-0.5 flex items-center gap-2 text-xs">
                  <span>{KIND_LABEL[item.kind] ?? item.kind}</span>
                  <span>·</span>
                  <span>
                    {item.tool_count} {translate("host:m_e43b2a10830f")}
                  </span>
                  <span>·</span>
                  <span>v{item.latest_version}</span>
                </div>
              </button>
            ))}
            {!list.isLoading && items.length === 0 && !creating ? (
              <p className="text-muted-foreground px-3 py-6 text-xs leading-relaxed">
                {" "}
                {translate("host:m_03dcade3299b")}{" "}
              </p>
            ) : null}
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {creating ? (
            <CreateForm
              kind={creating}
              busy={create.isPending}
              onCancel={() => setCreating(null)}
              onSubmit={async (draft) => {
                try {
                  const made = await create.mutateAsync(draft);
                  toast.success(
                    translate("host:m_70458a1c9a9d", {
                      v0: made.label,
                      v1: (made.tools ?? []).length,
                    }),
                  );
                  setCreating(null);
                  setPicked(made.id);
                } catch (error) {
                  toast.error(
                    error instanceof Error ? error.message : translate("host:m_2ca15f1e2bb7"),
                  );
                }
              }}
            />
          ) : detail.data ? (
            <Detail
              capability={detail.data}
              versions={versions.data ?? []}
              usages={usages.data ?? []}
              refreshing={refresh.isPending}
              onRefresh={async () => {
                try {
                  const result = await refresh.mutateAsync(detail.data!.id);
                  if (!result.created) {
                    toast.success(translate("host:m_af25dd66321a"));
                    return;
                  }
                  const diff = result.diff ?? {};
                  const added = diff.added ?? [];
                  const removed = diff.removed ?? [];
                  const changed = diff.changed ?? [];
                  const parts = [
                    added.length ? translate("host:m_8e7f55c0ce00", { v0: added.length }) : "",
                    removed.length ? translate("host:m_12f23f3d597e", { v0: removed.length }) : "",
                    changed.length ? translate("host:m_a041804fc27e", { v0: changed.length }) : "",
                  ].filter(Boolean);
                  toast.warning(
                    translate("host:m_ad4572eb85d6", { v0: result.version, v1: parts.join(" / ") }),
                    {
                      description: translate("host:m_6e896167ad2a"),
                    },
                  );
                } catch (error) {
                  toast.error(
                    error instanceof Error ? error.message : translate("host:m_6106f0a12583"),
                  );
                }
              }}
              onDelete={async () => {
                deleteAsset({
                  name: detail.data!.label,
                  path: `/capabilities/${encodeURIComponent(detail.data!.id)}`,
                  onDeleted: () => {
                    setPicked(null);
                  },
                });
              }}
            />
          ) : (
            <Card className="text-muted-foreground flex h-full items-center justify-center text-sm">
              {" "}
              {translate("host:m_b1d84b139433")}{" "}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}



function CreateForm({
  kind,
  busy,
  onCancel,
  onSubmit,
}: {
  kind: Kind;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (draft: CapabilityDraft) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [draft, setDraft] = useState<CapabilityDraft>(() => emptyDraft(kind));
  const [credText, setCredText] = useState("");
  const upload = useUploadPlugin();
  const fileRef = useRef<HTMLInputElement>(null);
  const meta = KINDS.find((item) => item.value === kind)!;


  const source: ProviderSource = draft.source ?? {};
  const patchSource = (patch: Partial<ProviderSource>) =>
    setDraft((prev) => ({ ...prev, source: { ...(prev.source ?? {}), ...patch } }));

  const credentials = useMemo(() => {
    const out: Record<string, string> = {};
    for (const line of credText.split("\n")) {
      const at = line.indexOf(":");
      if (at <= 0) continue;
      const key = line.slice(0, at).trim();
      if (key) out[key] = line.slice(at + 1).trim();
    }
    return out;
  }, [credText]);

  return (
    <Card className="flex h-full min-h-0 flex-col gap-4 overflow-auto p-5">
      <div>
        <h2 className="text-sm font-medium">
          {translate("host:m_7c724e48f283")} {localizedRecordField(meta, "label", uiLocale)}
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">{meta.hint}</p>
      </div>

      <Field>
        <FieldLabel htmlFor="cap-label">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
        <Input
          id="cap-label"
          value={draft.label}
          placeholder={translate("host:m_04e0d163198e")}
          onChange={(event) => setDraft({ ...draft, label: event.target.value })}
        />
      </Field>

      {kind === "openapi" ? (
        <>
          <Field>
            <FieldLabel htmlFor="cap-schema">OpenAPI / Swagger</FieldLabel>
            <FieldDescription> {translate("host:m_ee75a5acdef2")} </FieldDescription>
            <Textarea
              id="cap-schema"
              rows={14}
              className="figure text-xs"
              value={source.schema_text ?? ""}
              placeholder={SAMPLE_OPENAPI}
              onChange={(event) => patchSource({ schema_text: event.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="cap-base">{translate("host:m_b7d5b98b4ede")}</FieldLabel>
            <FieldDescription> {translate("host:m_2fa2326ef0f6")} </FieldDescription>
            <Input
              id="cap-base"
              value={source.base_url ?? ""}
              placeholder="https://api.example.com"
              onChange={(event) => patchSource({ base_url: event.target.value })}
            />
          </Field>
        </>
      ) : null}

      {kind === "mcp" ? (
        <Field>
          <FieldLabel htmlFor="cap-server">{translate("host:m_d3716cc5a2f5")}</FieldLabel>
          <FieldDescription>{translate("host:m_d82f5932b080")}</FieldDescription>
          <Input
            id="cap-server"
            value={source.server_url ?? ""}
            placeholder="https://tools.example.com/mcp"
            onChange={(event) => patchSource({ server_url: event.target.value })}
          />
        </Field>
      ) : null}

      {kind === "difypkg" ? (
        <Field>
          <FieldLabel>{translate("host:m_2f965f0c5a2b")}</FieldLabel>
          <FieldDescription className="text-warning-foreground">
            <TriangleAlert className="mr-1 inline size-3.5 align-[-2px]" />{" "}
            {translate("host:m_11e3bfbcad62")}{" "}
          </FieldDescription>
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".difypkg,.zip"
              className="hidden"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                try {
                  const info = await upload.mutateAsync(file);
                  patchSource({ package_digest: info.digest, package_name: info.name });
                  setDraft((prev) => ({
                    ...prev,
                    label: prev.label || info.label || info.name,
                    description: prev.description || info.description,
                  }));
                  toast.success(
                    translate("host:m_bd2f6d6d9388", {
                      v0: info.label || info.name,
                      v1: info.version,
                    }),
                  );
                } catch (error) {
                  toast.error(
                    error instanceof Error ? error.message : translate("host:m_f4ca21ad1ec2"),
                  );
                } finally {
                  event.target.value = "";
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={upload.isPending}
              onClick={() => fileRef.current?.click()}
            >
              <Upload className="size-3.5" />
              {upload.isPending
                ? translate("host:m_eef17df89976")
                : translate("host:m_b7fb4823af81")}
            </Button>
            {source.package_digest ? (
              <span className="text-muted-foreground figure text-xs">
                {source.package_name} · {source.package_digest.slice(0, 12)}
              </span>
            ) : null}
          </div>
          {upload.isPending ? (
            <p className="text-muted-foreground text-xs"> {translate("host:m_64b7ceafa41f")} </p>
          ) : null}
        </Field>
      ) : null}

      <Field>
        <FieldLabel htmlFor="cap-cred">{translate("host:m_6b643a9cef61")}</FieldLabel>
        <FieldDescription> {translate("host:m_1cc8af89d728")} </FieldDescription>
        <Textarea
          id="cap-cred"
          rows={3}
          className="figure text-xs"
          value={credText}
          placeholder={"Authorization: Bearer xxx\nX-Tenant: demo"}
          onChange={(event) => setCredText(event.target.value)}
        />
      </Field>

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={busy || !draft.label.trim()}
          onClick={() => onSubmit({ ...draft, credentials })}
        >
          {busy ? translate("host:m_95957f358a5b") : translate("host:m_7a8a11ead507")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {" "}
          {translate("host:m_2cd0f3be8738")}{" "}
        </Button>
      </div>
    </Card>
  );
}



function Detail({
  capability,
  versions,
  usages,
  refreshing,
  onRefresh,
  onDelete,
}: {
  capability: import("@/lib/contracts.gen").Capability;
  versions: import("@/lib/contracts.gen").CapabilityVersion[];
  usages: import("@/lib/contracts.gen").CapabilityUsage[];
  refreshing: boolean;
  onRefresh: () => void;
  onDelete: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [tool, setTool] = useState<string>("");
  const tools = capability.tools ?? [];
  const picked = tools.find((item) => item.name === tool) ?? tools[0];
  const stale = usages.filter((item) => item.stale);

  return (
    <Card className="flex h-full min-h-0 flex-col overflow-hidden p-0">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <Plug className="text-muted-foreground size-4" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {localizedRecordField(capability, "label", uiLocale)}
          </div>
          <div className="text-muted-foreground text-xs">
            {KIND_LABEL[capability.kind] ?? capability.kind} {translate("host:m_ca0b53cf6fe3")}{" "}
            {capability.latest_version} {translate("host:m_c78955bfe294")} {tools.length}{" "}
            {translate("host:m_e43b2a10830f")}{" "}
          </div>
        </div>
        <Button size="sm" variant="outline" disabled={refreshing} onClick={onRefresh}>
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />{" "}
          {translate("host:m_6fd87b322eaa")}{" "}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDelete}>
          <Trash2 className="size-3.5" />
        </Button>
      </header>

      <Tabs defaultValue="tools" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mx-4 mt-3 self-start">
          <TabsTrigger value="tools">{translate("host:m_5ca6730d4415")}</TabsTrigger>
          <TabsTrigger value="usages">
            {" "}
            {translate("host:m_33fe56244a04")}{" "}
            {stale.length ? (
              <Badge variant="destructive" className="ml-1.5 h-4 px-1 text-[10px]">
                {stale.length}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="versions">{translate("host:m_5f76b2bf82dd")}</TabsTrigger>
        </TabsList>

        <TabsContent value="tools" className="min-h-0 flex-1 overflow-auto p-4">
          {tools.length === 0 ? (
            <p className="text-muted-foreground text-sm">{translate("host:m_ce77f49e97f1")}</p>
          ) : (
            <div className="flex min-h-0 gap-4">
              <div className="w-56 shrink-0 space-y-1 overflow-auto">
                {tools.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => setTool(item.name)}
                    className={cn(
                      "w-full rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                      picked?.name === item.name ? "bg-accent" : "hover:bg-accent/60",
                    )}
                  >
                    <div className="truncate font-medium">{item.label || item.name}</div>
                    <div className="text-muted-foreground figure truncate text-[11px]">
                      {localizedRecordField(item, "name", uiLocale)}
                    </div>
                  </button>
                ))}
              </div>
              {picked ? <ToolPanel providerId={capability.id} tool={picked} /> : null}
            </div>
          )}
        </TabsContent>

        <TabsContent value="usages" className="min-h-0 flex-1 overflow-auto p-4">
          <p className="text-muted-foreground mb-3 text-xs leading-relaxed">
            {" "}
            {translate("host:m_9a98b816c1db")}{" "}
          </p>
          {usages.length === 0 ? (
            <p className="text-muted-foreground text-sm">{translate("host:m_427a7c85a6a7")}</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="text-muted-foreground">
                <tr className="border-b text-left">
                  <th className="py-1.5 pr-3 font-normal">{translate("host:m_bdd207e8c6e3")}</th>
                  <th className="py-1.5 pr-3 font-normal">{translate("host:m_2410d860f093")}</th>
                  <th className="py-1.5 pr-3 font-normal">{translate("host:m_5ca6730d4415")}</th>
                  <th className="py-1.5 font-normal">{translate("host:m_7f8494360d08")}</th>
                </tr>
              </thead>
              <tbody>
                {usages.map((item) => (
                  <tr
                    key={`${item.workflow_id}-${item.flow_version}-${item.node_id}`}
                    className="border-b last:border-0"
                  >
                    <td className="py-1.5 pr-3">
                      {item.workflow_name}
                      {item.flow_version === 0 ? (
                        <span className="text-muted-foreground ml-1">
                          {translate("host:m_a8f04ac83dd9")}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-3">{item.node_label}</td>
                    <td className="figure py-1.5 pr-3">{item.tool_name}</td>
                    <td className="py-1.5">
                      {item.stale ? (
                        <span className="text-destructive inline-flex items-center gap-1">
                          <CircleAlert className="size-3" />v{item.pinned_version}{" "}
                          {translate("host:m_0b62ba8fb714")}{" "}
                        </span>
                      ) : (
                        <span className="figure">v{item.pinned_version}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </TabsContent>

        <TabsContent value="versions" className="min-h-0 flex-1 overflow-auto p-4">
          <div className="space-y-2">
            {versions.map((item) => (
              <div key={item.version} className="rounded-md border px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="figure font-medium">v{item.version}</span>
                  <span className="text-muted-foreground">
                    {(item.tools ?? []).length} {translate("host:m_e43b2a10830f")}
                  </span>
                  {item.created_at ? (
                    <span className="text-muted-foreground">{formatInstant(item.created_at)}</span>
                  ) : null}
                </div>
                {item.note ? <p className="text-muted-foreground mt-1">{item.note}</p> : null}
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </Card>
  );
}



function ToolPanel({ providerId, tool }: { providerId: string; tool: ToolSpec }) {
  const { locale: uiLocale } = useLocale();

  const [values, setValues] = useState<Record<string, string>>({});
  const run = useTryTool();

  return (
    <div className="min-w-0 flex-1 space-y-3">
      <div>
        <div className="text-sm font-medium">{tool.label || tool.name}</div>
        {tool.description ? (
          <p className="text-muted-foreground mt-0.5 text-xs">
            {localizedRecordField(tool, "description", uiLocale)}
          </p>
        ) : null}
        {!tool.safe_to_repeat ? (
          <p className="text-muted-foreground mt-1 text-[11px]">
            {" "}
            {translate("host:m_714487544432")}{" "}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        {(tool.params ?? []).map((param) => (
          <div key={param.name} className="grid grid-cols-[10rem_1fr] items-center gap-2">
            <label className="truncate text-xs" title={param.description}>
              {param.label || param.name}
              {param.required ? <span className="text-destructive ml-0.5">*</span> : null}
            </label>
            {(param.options ?? []).length > 0 ? (
              <Select
                value={values[param.name] ?? ""}
                onValueChange={(value) => setValues({ ...values, [param.name]: value })}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder={translate("host:m_0e864871105b")} />
                </SelectTrigger>
                <SelectContent>
                  {(param.options ?? []).map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label || option.value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                className="h-8 text-xs"
                type={param.type === "secret" ? "password" : "text"}
                placeholder={param.type === "json" ? "JSON" : param.type}
                value={values[param.name] ?? ""}
                onChange={(event) => setValues({ ...values, [param.name]: event.target.value })}
              />
            )}
          </div>
        ))}
      </div>

      <Button
        size="sm"
        disabled={run.isPending}
        onClick={() =>
          run.mutate({
            id: providerId,
            payload: { tool_name: tool.name, parameters: values, version: 0 },
          })
        }
      >
        <Play className="size-3.5" />
        {run.isPending ? translate("host:m_1086b6232d9b") : translate("host:m_2b373cf44086")}
      </Button>

      {run.data ? (
        <div className="space-y-2">
          <div className="text-muted-foreground text-xs">
            {run.data.ok ? translate("host:m_053461ce86d2") : translate("host:m_28384d7afd2e")} ·{" "}
            {run.data.duration_ms}ms
          </div>
          {run.data.error ? (
            <pre className="text-destructive figure bg-muted/50 max-h-48 overflow-auto rounded-md p-2 text-[11px] whitespace-pre-wrap">
              {run.data.error}
            </pre>
          ) : null}
          {(run.data.logs ?? []).length > 0 ? (
            <pre className="text-muted-foreground figure bg-muted/50 max-h-32 overflow-auto rounded-md p-2 text-[11px]">
              {(run.data.logs ?? []).join("\n")}
            </pre>
          ) : null}
          {run.data.data !== null && run.data.data !== undefined ? (
            <pre className="figure bg-muted/50 max-h-64 overflow-auto rounded-md p-2 text-[11px]">
              {JSON.stringify(run.data.data, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}
      {run.error ? (
        <p className="text-destructive text-xs">
          {run.error instanceof Error ? run.error.message : translate("host:m_f190fa446150")}
        </p>
      ) : null}
    </div>
  );
}
