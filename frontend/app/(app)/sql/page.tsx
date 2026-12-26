"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { ResponsiveWorkspace } from "@/components/workspace/responsive-workspace";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { Database, Play } from "lucide-react";
import { History, PanelLeftClose, PanelLeftOpen } from "@/components/icons/animated";
import { toast } from "sonner";

import { KeepAlive } from "@/components/keep-alive";
import type { SqlEditorHandle } from "@/components/sql/editor";
import { FunctionReference } from "@/components/sql/functions";
import { SqlResultGrid, type SqlTotal } from "@/components/sql/result-grid";
import { SourceSelect } from "@/components/sql/source-select";
import { SqlTableBrowser } from "@/components/sql/table-browser";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NotebookCell } from "@/components/ui/notebook-cell";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { SqlHistoryEntry, SqlResult, SqlValidation } from "@/lib/contracts.gen";
import { formatCount, formatRelative } from "@/lib/format";
import {
  useConnections,
  useRunSql,
  useDatasets,
  useSqlCount,
  useSqlHistory,
  useSqlSchema,
} from "@/lib/hooks";
import { tabKeyFor } from "@/lib/page-tabs";
import { sqlWithTable } from "@/lib/sql-bindings";
import { formatSql } from "@/lib/sql/format";
import { cachedProvider, connectionFetchers, platformFetchers } from "@/lib/sql/schema-provider";
import {
  PLATFORM_SOURCE,
  dialectOf,
  qualifiedName,
  restoreSource,
  sameSource,
  sourceKey,
  toSource,
  type SqlSource,
} from "@/lib/sql/source";
import { readTabState, useTabState, writeTabState } from "@/lib/tab-state";



async function validatePlatformSql(sql: string): Promise<string | null> {
  const result = await api.post<SqlValidation>("/sql/validate", { sql });

  return result.ok ? null : (result.error ?? null);
}

const SqlEditor = dynamic(() => import("@/components/sql/editor"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});


const TAB = tabKeyFor("/sql", "");


export default function SqlPage() {
  return (
    <KeepAlive id={TAB}>
      <SqlConsole />
    </KeepAlive>
  );
}

function SqlConsole() {
  const { locale: uiLocale } = useLocale();

  const [text, setText] = useTabState(TAB, "sql.text", "");
  useEffect(() => {
    if (text === "SELECT 1" && !readTabState(TAB, "page.unsaved")) setText("");
  }, [text, setText]);
  const [result, setResultState] = useState<SqlResult | null>(null);

  const [total, setTotal] = useState<SqlTotal>(null);
  const generation = useRef(0);
  const setResult = (next: SqlResult | null) => {
    generation.current += 1;
    setResultState(next);
    setTotal(null);
  };

  const [tablesOpen, setTablesOpen] = useTabState(TAB, "sql.tablesOpen", true);
  const [limit, setLimit] = useState(500);


  const scopeDatasets = useDatasets();
  const fullSchema = useSqlSchema(null);
  const platformDatasets = useMemo(() => {
    const all = fullSchema.data?.datasets ?? [];
    if (!scopeDatasets.data) return all;
    const inScope = new Set(scopeDatasets.data.map((d) => d.id));
    return all.filter((d) => inScope.has(d.source_id));
  }, [fullSchema.data, scopeDatasets.data]);

  const connections = useConnections();

  const sources = useMemo<SqlSource[]>(
    () => [
      PLATFORM_SOURCE,
      ...(connections.data ?? []).filter((item) => item.spec.enabled !== false).map(toSource),
    ],
    [connections.data],
  );
  const [source, setSource] = useState<SqlSource>(PLATFORM_SOURCE);

  const [schema, setSchema] = useState("");
  const dialect = dialectOf(source);

  const currentKey = useRef(sourceKey(source));
  currentKey.current = sourceKey(source);
  const editor = useRef<SqlEditorHandle>(null);

  const provider = useMemo(
    () =>
      source.kind === "platform"
        ? cachedProvider(platformFetchers(platformDatasets))
        : cachedProvider(connectionFetchers(source.id, api.get), schema || source.defaultSchema),
    [source, schema, platformDatasets],
  );
  const history = useSqlHistory();
  const run = useRunSql();
  const countRows = useSqlCount();

  const forbidden = fullSchema.error instanceof ApiError && fullSchema.error.status === 403;

  const execute = () => {
    if (!text.trim()) return;
    setResult(null);


    const requested = sourceKey(source);
    const request = {
      sql: text,
      limit,
      ...(source.kind === "connection" ? { connection_id: source.id, schema_name: schema } : {}),
    };
    run.mutate(request, {
      onSuccess: (data) => {
        if (requested !== currentKey.current) return;
        setResult(data);
        if (!data.truncated) return;

        const mine = generation.current;
        setTotal("counting");
        countRows.mutate(request, {
          onSuccess: (counted) => mine === generation.current && setTotal(counted.total),
          onError: (error) =>
            mine === generation.current &&
            setTotal({ error: error instanceof Error ? error.message : String(error) }),
        });
      },
      onError: (error) => {
        if (requested !== currentKey.current) return;
        toast.error(translate("host:m_9344597efd49"), {
          description: error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
        });
      },
    });
  };
  const updateText = (next: string) => {
    setText(next);
    writeTabState(TAB, "page.unsaved", next.trim() !== "");
  };


  const replaceText = (next: string) => {
    if (!editor.current?.replaceAll(next)) updateText(next);
  };

  const changeSource = (next: SqlSource) => {
    if (sameSource(next, source)) return;
    setSource(next);
    setSchema("");
    setResult(null);

    if (text.trim())
      toast.info(
        translate("host:m_878df64e69c8", {
          v0: next.kind === "platform" ? translate("host:m_a3a7fd7b4776") : next.name,
        }),
      );
  };

  const pickTable = (next: SqlSource, database: string | null, table: string) => {
    if (!sameSource(next, source)) changeSource(next);
    const name = qualifiedName(dialectOf(next), database, table);
    if (!text.trim()) replaceText(sqlWithTable("", name));
    else editor.current?.insertAtCursor(name);
  };
  const format = () => {
    try {
      replaceText(formatSql(text, dialect));
    } catch (error) {
      toast.error(
        translate("host:m_109c7db33011", {
          v0: error instanceof Error ? error.message.split("\n")[0] : "",
        }),
      );
    }
  };

  const restore = (entry: SqlHistoryEntry) => {
    replaceText(entry.sql);
    const { source: restored, reason } = restoreSource(entry, sources);
    if (restored) {
      if (!sameSource(restored, source)) {
        setSource(restored);
        setSchema("");
        setResult(null);
      }
    } else if (reason === "unavailable") {
      toast.warning(translate("host:m_c170322c4712", { v0: entry.connection_id ?? "" }));
    } else {
      toast.warning(translate("host:m_48e727b398a9"));
    }
  };

  if (forbidden) {
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>{translate("host:m_676006981d1c")}</AlertTitle>
        <AlertDescription>{translate("host:m_4476bc4a357c")}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="minimal-dots -m-4 flex flex-1 flex-col gap-3 p-4 md:-m-6 md:p-6 lg:-m-8 lg:p-8">



      <ResponsiveWorkspace
        className="lg:h-[calc(100dvh-9.25rem)] lg:min-h-[560px] lg:flex-none lg:overflow-hidden lg:px-px lg:pt-2 lg:pb-px"
        views={[
          { id: "resources", label: translate("host:m_52daa71ebc31") },
          { id: "canvas", label: "SQL" },
          { id: "results", label: translate("host:m_bb7ef73495dd") },
        ]}
        initialView="canvas"
      >
        <div className="workspace-body query-workspace flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
          <Card
            data-workspace-panel="resources"
            className={cn(
              "flex shrink-0 flex-col gap-0 py-0 lg:h-full lg:min-h-0 lg:w-[260px] lg:overflow-hidden",
              !tablesOpen && "lg:hidden",
            )}
          >
            <Tabs defaultValue="schema" className="flex min-h-0 flex-1 flex-col gap-0">
              <TabsList className="m-2 grid grid-cols-2">
                <TabsTrigger value="schema">
                  <Database className="size-3.5" />
                  {translate("host:m_c35f80840b4b")}{" "}
                </TabsTrigger>
                <TabsTrigger value="history">
                  <History className="size-3.5" /> {translate("host:m_b0385cfe4b42")}{" "}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="schema" className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {fullSchema.isLoading ? <Skeleton className="m-2 h-24 w-full" /> : null}
                {!fullSchema.isLoading && (
                  <SqlTableBrowser
                    source={source}
                    sources={sources}
                    platformDatasets={platformDatasets}
                    onSelectSource={changeSource}
                    onPickTable={pickTable}
                  />
                )}
              </TabsContent>

              <TabsContent value="history" className="min-h-0 flex-1">
                <ScrollArea className="h-full">
                  <div className="space-y-1 p-2">
                    {(history.data ?? []).map((entry) => (
                      <button
                        key={entry.id}
                        className="hover:bg-muted/60 w-full rounded-sm px-1.5 py-1 text-left"
                        onClick={() => restore(entry)}
                      >
                        <p className="figure line-clamp-2 text-[11px] leading-snug">{entry.sql}</p>
                        <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-[10px]">
                          {entry.status === "failed" ? (
                            <span className="text-destructive">
                              {translate("host:m_28384d7afd2e")}
                            </span>
                          ) : (
                            <span className="figure">
                              {formatCount(entry.row_count)} {translate("host:m_4cc7b00050cb")}
                            </span>
                          )}
                          <span>·</span>
                          <span>{formatRelative(entry.executed_at)}</span>
                        </p>
                      </button>
                    ))}
                    {(history.data ?? []).length === 0 ? (
                      <p className="text-muted-foreground p-2 text-xs">
                        {" "}
                        {translate("host:m_4884487c6f8b")}{" "}
                      </p>
                    ) : null}
                  </div>
                </ScrollArea>
              </TabsContent>
            </Tabs>
          </Card>

          <div className="workspace-query-columns flex min-h-0 min-w-0 flex-1 flex-col gap-4">

            <div
              data-workspace-panel="canvas"
              className="bg-card flex min-h-[220px] flex-[2] flex-col rounded-lg border"
            >
              <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="hidden lg:inline-flex"
                  aria-label={translate(
                    tablesOpen ? "common:sql.tables.collapse" : "common:sql.tables.expand",
                  )}
                  title={translate(
                    tablesOpen ? "common:sql.tables.collapse" : "common:sql.tables.expand",
                  )}
                  onClick={() => setTablesOpen(!tablesOpen)}
                >
                  {tablesOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                </Button>
                <SourceSelect
                  sources={sources}
                  value={source}
                  onChange={changeSource}
                  schema={schema}
                  onSchemaChange={setSchema}
                />
                <span className="text-muted-foreground hidden text-xs xl:inline">
                  {translate("host:m_6f28c307f193")}
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <Select value={String(limit)} onValueChange={(value) => setLimit(Number(value))}>
                    <SelectTrigger
                      size="sm"
                      aria-label={translate("host:m_d16a2daf75aa")}
                      className="w-28"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[500, 1000, 5000].map((rows) => (
                        <SelectItem key={rows} value={String(rows)}>
                          {" "}
                          {translate("host:m_eea3b2d2f03b")} {rows}{" "}
                          {translate("host:m_4cc7b00050cb")}{" "}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button size="sm" variant="outline" disabled={!text.trim()} onClick={format}>
                    {translate("host:m_f69273dbbebf")}
                  </Button>
                  <Button size="sm" disabled={run.isPending || !text.trim()} onClick={execute}>
                    {run.isPending ? <Spinner /> : <Play />} {translate("host:m_32c8d373afe0")}
                  </Button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-auto border-t border-t-(--rule,var(--border))">
                <SqlEditor
                  value={text}
                  onChange={updateText}
                  dialect={dialect}
                  provider={provider}
                  onSubmit={execute}
                  onFormat={format}
                  validate={source.kind === "platform" ? validatePlatformSql : undefined}
                  runError={run.error instanceof ApiError ? run.error.message : null}
                  handle={editor}
                />
              </div>
              <div className="text-muted-foreground border-t border-t-(--rule,var(--border)) px-3 py-1.5 text-[11px]">
                {translate("host:m_e2d9a80db72b")}
              </div>
            </div>

            <NotebookCell
              data-workspace-panel="results"
              label={translate("host:m_bb7ef73495dd")}
              className="flex min-h-[160px] flex-[3] flex-col"
              bodyClassName="flex min-h-0 flex-1 flex-col"
            >
              <div className="flex min-h-0 flex-1 flex-col border-t border-t-(--rule,var(--border))">
                <SqlResultGrid result={result} total={total} loading={run.isPending} />
              </div>
            </NotebookCell>
          </div>

          <FunctionReference
            dialect={dialect}
            onInsert={(text) => editor.current?.insertAtCursor(text)}
            className="bg-card hidden rounded-lg border lg:flex"
          />
        </div>
      </ResponsiveWorkspace>

      <div data-slot="workspace-statusbar" className="minimal-statusbar" role="status">
        <span className="flex items-center gap-1.5">
          <i
            className={cn(
              "size-1.5 rounded-full",
              run.isPending ? "bg-warning animate-pulse" : "bg-success",
            )}
          />
          {run.isPending ? translate("host:m_65f9322365d5") : translate("host:m_b073db9c0bd6")}
        </span>
        <span className="truncate">
          {source.kind === "connection"
            ? translate("host:m_f1e4b159b4bd", { v0: source.name })
            : translate("host:m_a3a7fd7b4776")}
        </span>
        <span className="ml-auto flex items-center gap-4">
          <span>
            {translate("host:m_eea3b2d2f03b")} <span className="figure">{limit}</span>{" "}
            {translate("host:m_4cc7b00050cb")}
          </span>
          {result ? <span className="figure">{formatCount(result.duration_ms)} ms</span> : null}
        </span>
      </div>
    </div>
  );
}
