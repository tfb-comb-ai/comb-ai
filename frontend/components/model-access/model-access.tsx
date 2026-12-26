"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Bot,
  Cable,
  KeyRound,
  LayoutDashboard,
  Play,
  Server,
  Sheet,
  type LucideIcon,
} from "lucide-react";
import { Copy, CheckDraw } from "@/components/icons/animated";

import { McpClientList, McpToolCatalog } from "@/components/model-access/mcp-tools";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { PageHeader } from "@/components/page-header";
import { ResultTable } from "@/components/result-table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { localizedRecordField } from "@/i18n/record-text";
import { translate } from "@/i18n/runtime";
import { api, ApiError } from "@/lib/api";
import type {
  NativeQueryRequest,
  NativeQueryResult,
  PublishedSemanticModel,
  QueryResult,
} from "@/lib/contracts.gen";
import { CONNECT_PATH } from "@/lib/connect-ai";
import { docUrl } from "@/lib/docs";
import { accessSnippets, nativeQuery, pgEndpoint } from "@/lib/model-access";
import { toQueryResult } from "@/lib/native-query";
import { settingsHref } from "@/lib/settings-route";
import { cn } from "@/lib/utils";

type Channel = "json" | "mcp" | "pg" | "excel";







export function ModelAccess() {
  const { locale } = useLocale();
  usePageTabTitle(translate("host:m_bc9b653fb094"));
  const search = useSearchParams();
  const [channel, setChannel] = useState<Channel>("json");
  const [modelId, setModelId] = useState(search.get("id") ?? "");
  const [view, setView] = useState("");

  const [origin, setOrigin] = useState("https://<host>");
  const [host, setHost] = useState("<host>");
  useEffect(() => {
    setOrigin(window.location.origin);
    setHost(window.location.hostname);
  }, []);

  const models = useQuery({
    queryKey: ["published-workbench-models"],
    queryFn: () => api.request<PublishedSemanticModel[]>("/semantic-models/published"),
  });

  const sqlHosts = useQuery({
    queryKey: ["semantic-model-sql-hosts"],
    queryFn: () => api.request<string[]>("/semantic-models/sql-hosts"),
  });
  const sqlEndpoint = useQuery({
    queryKey: ["semantic-model-sql-endpoint"],
    queryFn: () => api.request<string>("/semantic-models/sql-endpoint"),
  });
  const pg = pgEndpoint(sqlEndpoint.data, host);

  const pgHosts = pg.pgTls
    ? [pg.pgHost]
    : [host, ...(sqlHosts.data ?? []).filter((h) => h !== host)].filter(Boolean);
  const model = models.data?.find((m) => m.id === modelId) ?? models.data?.[0];
  const viewMeta = model?.members.find((v) => v.name === view) ?? model?.members[0];
  const target = {
    origin,
    ...pg,
    modelId: model?.id ?? "<model_id>",
    view: viewMeta?.name ?? "<view>",
    measure: viewMeta?.measures[0]?.name,

    dimension: (viewMeta?.dimensions.find((d) => d.type !== "time") ?? viewMeta?.dimensions[0])
      ?.name,
  };
  const snippets = accessSnippets(target);
  const tokenHref = settingsHref({ scope: "account", section: "tokens" });

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate("host:m_bc9b653fb094")}
        description={translate("host:m_e43c6cd97c53")}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href={docUrl("access/overview")}>
                <BookOpen /> {translate("host:m_8914957fc91d")}
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href={tokenHref}>
                <KeyRound /> {translate("host:m_e0db236f3d3f")}
              </Link>
            </Button>
          </>
        }
      />

      <LayerDiagram active={channel} onPick={setChannel} />

      <Card>
        <CardContent className="space-y-5">
          {models.isLoading ? (
            <Skeleton className="h-9 w-full max-w-xl" />
          ) : !model ? (
            <Alert>
              <AlertDescription>{translate("host:m_0f6ab680f267")}</AlertDescription>
            </Alert>
          ) : (
            <div className="grid max-w-xl gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="access-model">{translate("host:m_0dcd014156b8")}</FieldLabel>
                <Select
                  value={model.id}
                  onValueChange={(id) => {
                    setModelId(id);
                    setView("");
                  }}
                >
                  <SelectTrigger id="access-model" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {models.data?.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {localizedRecordField(m, "name", locale) || m.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="access-view">{translate("host:m_1c5c06713870")}</FieldLabel>
                <Select value={viewMeta?.name ?? ""} onValueChange={setView}>
                  <SelectTrigger id="access-view" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {model.members.map((v) => (
                      <SelectItem key={v.name} value={v.name}>
                        {localizedRecordField(v, "title", locale) || v.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          )}
          <p className="text-muted-foreground text-sm">{translate("host:m_ffb2cf9afa48")}</p>

          <Tabs value={channel} onValueChange={(v) => setChannel(v as Channel)}>
            <TabsList>
              <TabsTrigger value="json">JSON API</TabsTrigger>
              <TabsTrigger value="mcp">MCP</TabsTrigger>
              <TabsTrigger value="pg">{translate("host:m_9e8209c46204")}</TabsTrigger>
              <TabsTrigger value="excel">Excel</TabsTrigger>
            </TabsList>

            <TabsContent value="json" className="space-y-4 pt-2">
              <Lead doc="access/json-api">{translate("host:m_f74099ea7d2f")}</Lead>
              <Snippet label="curl" code={snippets.json.curl} />
              <Snippet label="Python" code={snippets.json.python} />
              <Snippet label="JavaScript" code={snippets.json.javascript} />
              {model && viewMeta ? (
                <TryQuery key={`${model.id}/${viewMeta.name}`} request={nativeQuery(target)} />
              ) : null}
            </TabsContent>

            <TabsContent value="mcp" className="space-y-5 pt-2">
              <Lead doc="access/mcp">{translate("host:m_de6bdb25dd51")}</Lead>
              <Button asChild size="sm" variant="secondary">
                <Link href={CONNECT_PATH}>
                  <Cable /> {translate("host:m_4bae19d9805e")}
                </Link>
              </Button>
              <McpClientList />
              <McpToolCatalog />
              <Snippet label="Claude Code" code={snippets.mcp.claudeCode} />
              <Snippet label={translate("host:m_bb99c746f710")} code={snippets.mcp.config} />
              <Snippet label={translate("host:m_7c8a178c453c")} code={snippets.mcp.curl} />
            </TabsContent>

            <TabsContent value="pg" className="space-y-4 pt-2">
              <Lead doc="access/sql-api">{translate("host:m_08cf01026851")}</Lead>
              <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
                {(
                  [
                    [translate("host:m_e87d9f23a3f5"), pgHosts.join(", ")],
                    [translate("host:m_e71ac32b544b"), String(pg.pgPort)],
                    [
                      translate("host:m_1a3f0617d6de"),
                      `${target.modelId}（${translate("host:m_51028afc8de1")}）`,
                    ],
                    [translate("host:m_a621ab606db2"), translate("host:m_ab8e0c68fd0f")],
                    [translate("host:m_5774c51cc2bf"), translate("host:m_5698d70562af")],
                    ["SSL", translate(pg.pgTls ? "host:m_612328a57cc0" : "host:m_c3664df54842")],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-mono break-all">{v}</dd>
                  </div>
                ))}
              </dl>
              <Alert>
                <AlertDescription>
                  {translate(pg.pgTls ? "host:m_54a494fa5cef" : "host:m_5ad6fa4168f8")}
                </AlertDescription>
              </Alert>
              <Snippet label="psql" code={snippets.pg.psql} />
              <Snippet label="Python" code={snippets.pg.python} />
            </TabsContent>

            <TabsContent value="excel" className="space-y-4 pt-2">
              <Lead doc="access/excel">{translate("host:m_ed0fc5c34c96")}</Lead>
              <ol className="text-muted-foreground list-decimal space-y-1 pl-5 text-sm">
                <li>{translate("host:m_b3f8614a6e91")}</li>
                <li>{translate("host:m_9e8e46f04792")}</li>
                <li>{translate("host:m_e79f749e64ad")}</li>
              </ol>
              <Snippet label="Power Query (M)" code={snippets.excel.powerQuery} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}

function Lead({ doc, children }: { doc: string; children: React.ReactNode }) {
  return (
    <p className="max-w-3xl text-sm leading-relaxed">
      {children}{" "}
      <Link href={docUrl(doc)} className="text-primary underline-offset-4 hover:underline">
        {translate("host:m_8e7d7fbf7d65")}
      </Link>
    </p>
  );
}

export function Snippet({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className="bg-muted/40 overflow-hidden rounded-lg border">
      <figcaption className="text-muted-foreground flex items-center justify-between border-b px-3 py-1.5 text-xs">
        <span className="font-medium">{label}</span>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          aria-label={translate("host:m_63d90d977348")}
          onClick={() =>
            void navigator.clipboard.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? <CheckDraw /> : <Copy />}
          {copied ? translate("host:m_8f6f8d979c98") : translate("host:m_63d90d977348")}
        </Button>
      </figcaption>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

function TryQuery({ request: body }: { request: NativeQueryRequest }) {
  const [result, setResult] = useState<QueryResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setResult(toQueryResult(await api.post<NativeQueryResult>("/query", body), body));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" onClick={run} disabled={busy}>
          <Play /> {translate("host:m_6f4d45e2e9ac")}
        </Button>
        <span className="text-muted-foreground text-xs">{translate("host:m_0df34494e835")}</span>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {result || busy ? (
        <div className="max-h-80 overflow-auto rounded-lg border">
          <ResultTable result={result ?? null} loading={busy} />
        </div>
      ) : null}
    </div>
  );
}

const SOURCES = ["PostgreSQL", "MySQL", "Oracle", "SQL Server", "ClickHouse", "Doris · StarRocks"];





function LayerDiagram({ active, onPick }: { active: Channel; onPick: (c: Channel) => void }) {
  const layers = [
    {
      title: translate("host:m_e4a2ec1d9359"),
      text: translate("host:m_55f3481c78c7"),
      color: "var(--chart-1)",
    },
    {
      title: translate("host:m_01c04016fbdf"),
      text: translate("host:m_ad3ea3af63f1"),
      color: "var(--chart-2)",
    },
    {
      title: translate("host:m_fa047d6f7b79"),
      text: translate("host:m_cbc5b4ab508e"),
      color: "var(--chart-3)",
    },
    {
      title: translate("host:m_c3f0ed2f6628"),
      text: "JSON API · MCP · PG",
      color: "var(--chart-4)",
    },
  ];
  const consumers: { icon: LucideIcon; title: string; via: string; channel?: Channel }[] = [
    {
      icon: LayoutDashboard,
      title: translate("host:m_d1ed58dee890"),
      via: translate("host:m_00374315b9be"),
    },
    { icon: Bot, title: translate("host:m_b48c8be327b3"), via: "MCP", channel: "mcp" },
    { icon: Server, title: translate("host:m_e61f9b35e3a7"), via: "JSON API", channel: "json" },
    {
      icon: Sheet,
      title: translate("host:m_6bb60a7e7edf"),
      via: translate("host:m_3248a8f51813"),
      channel: "pg",
    },
  ];
  return (
    <Card className="overflow-hidden">
      <CardContent className="grid items-center gap-6 lg:grid-cols-[minmax(0,11rem)_3rem_minmax(0,1fr)_3rem_minmax(0,15rem)] lg:gap-0">
        <div className="space-y-1.5">
          <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
            {translate("host:m_6e89737a00e1")}
          </p>
          {[...SOURCES, translate("host:m_e536b09d6102")].map((s) => (
            <div key={s} className="bg-muted/60 truncate rounded-full px-3 py-1 text-xs">
              {s}
            </div>
          ))}
        </div>
        <Wires count={7} converge="right" />
        <div className="rounded-2xl border border-dashed p-4">
          <p className="mb-3 text-center text-sm font-semibold">
            Cube Core{" "}
            <span className="text-muted-foreground font-normal">
              · {translate("host:m_ad9114b89bd9")}
            </span>
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {layers.map((l) => (
              <div
                key={l.title}
                className="flex min-h-28 flex-col justify-between rounded-xl p-3 text-white shadow-sm"

                style={{
                  background: `linear-gradient(160deg, color-mix(in oklab, ${l.color} 80%, black), color-mix(in oklab, ${l.color} 40%, black))`,
                }}
              >
                <p className="text-sm font-semibold">{l.title}</p>
                <p className="text-[11px] leading-snug opacity-90">{l.text}</p>
              </div>
            ))}
          </div>
        </div>
        <Wires count={4} converge="left" />
        <div className="space-y-2">
          <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
            {translate("host:m_25dee6759363")}
          </p>
          {consumers.map(({ icon: Icon, title, via, channel }) => {
            const body = (
              <>
                <Icon className="text-muted-foreground size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{title}</span>
                  <span className="text-muted-foreground block text-xs">{via}</span>
                </span>
              </>
            );
            const base =
              "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm";
            return channel ? (
              <button
                key={title}
                type="button"
                aria-pressed={active === channel}
                onClick={() => onPick(channel)}
                className={cn(
                  base,
                  "hover:bg-muted/60 transition-colors",
                  active === channel && "border-primary bg-primary/5",
                )}
              >
                {body}
              </button>
            ) : (
              <div key={title} className={base}>
                {body}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}


function Wires({ count, converge }: { count: number; converge: "left" | "right" }) {
  const ys = Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * 100);
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="text-muted-foreground/50 hidden h-full w-full lg:block"
    >
      {ys.map((y, i) => {
        const end = 40 + (20 * (i + 0.5)) / count;
        const [x0, y0, x1, y1] = converge === "right" ? [0, y, 100, end] : [0, end, 100, y];
        return (
          <path
            key={i}
            d={`M${x0},${y0} C50,${y0} 50,${y1} ${x1},${y1}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeDasharray="1 4"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}
