"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CircleAlert, CircleCheck, Play } from "lucide-react";

import { translate } from "@/i18n/runtime";
import { SqlEditor, type SqlEditorHandle } from "@/components/sql/editor";
import { FunctionReference } from "@/components/sql/functions";
import { SqlResultGrid } from "@/components/sql/result-grid";
import { ConnectionTree } from "@/components/sql/table-browser";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Spinner } from "@/components/ui/spinner";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/animate-ui/components/radix/tabs";
import { api } from "@/lib/api";
import type { SpaceConnectionSummary, WarehouseSqlRun } from "@/lib/contracts.gen";
import { useCatalogSchemas } from "@/lib/hooks";
import { t } from "@/lib/model-editor-text";
import { IDENTIFIER } from "@/lib/semantic-model";
import { sqlWithTable } from "@/lib/sql-bindings";
import { cachedProvider, catalogFetchers } from "@/lib/sql/schema-provider";
import { dialectForKind, type SqlSource } from "@/lib/sql/source";

export type SqlTable = {
  sql: string;
  name: string;
  columns: WarehouseSqlRun["columns"];
  primary_key: string[];
};

type LogEntry = {
  at: Date;
  sql: string;
  ms: number;
  rows?: number;
  columns?: number;
  error?: string;
};








export function WarehouseSqlDialog({
  spaceId,
  connection,
  initial,
  taken,
  onDone,
  onClose,
}: {
  spaceId: string;
  connection: SpaceConnectionSummary;

  initial?: { sql: string; primary_key: string[] };

  taken: ReadonlySet<string>;
  onDone: (table: SqlTable) => void;
  onClose: () => void;
}) {
  const base = `/spaces/${encodeURIComponent(spaceId)}/connections/${encodeURIComponent(connection.id)}`;
  const catalog = `${base}/catalog`;
  const [sql, setSql] = useState(initial?.sql ?? "");
  const [name, setName] = useState("");
  const [run, setRun] = useState<{ sql: string; response: WarehouseSqlRun } | null>(null);
  const [keys, setKeys] = useState<string[]>(initial?.primary_key ?? []);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [tab, setTab] = useState("preview");
  const [filter, setFilter] = useState("");
  const editor = useRef<SqlEditorHandle>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const dialect = dialectForKind(connection.kind);
  const schemas = useCatalogSchemas(catalog);
  const defaultSchema = schemas.data?.find((s) => s.is_default)?.name ?? "";
  const provider = useMemo(
    () => cachedProvider(catalogFetchers(catalog, api.get), defaultSchema),
    [catalog, defaultSchema],
  );
  const source: Extract<SqlSource, { kind: "connection" }> = {
    kind: "connection",
    id: connection.id,
    name: connection.name,
    connectionKind: connection.kind,
    defaultSchema,
  };
  const stale = run !== null && run.sql !== sql;
  const columns = run && !stale ? run.response.columns : [];
  const nameError = initial
    ? ""
    : !IDENTIFIER.test(name)
      ? translate("host:m_d2fc7b4cb788")
      : taken.has(name)
        ? translate("host:m_03658a2b080e", { v0: t.tableName(), v1: name })
        : "";

  async function execute() {
    if (!sql.trim() || running) return;
    const text = sql;
    const started = performance.now();
    setRunning(true);
    setError(null);
    try {
      const response = await api.post<WarehouseSqlRun>(`${base}/sql-run`, {
        sql: text,
        limit: 100,
      });
      const skipped = response.skipped ?? [];
      if (skipped.length) toast.info(t.skippedColumns(skipped.join("、")));
      setRun({ sql: text, response });
      setKeys((current) => current.filter((k) => response.columns.some((c) => c.column === k)));
      setLog((current) => [
        {
          at: new Date(),
          sql: text,
          ms: response.result?.duration_ms ?? Math.round(performance.now() - started),
          rows: response.result?.row_count,
          columns: response.columns.length,
        },
        ...current,
      ]);
      setTab(response.result ? "preview" : "columns");
    } catch (failure) {

      const message = (failure as Error).message;
      setError(message);
      setLog((current) => [
        { at: new Date(), sql: text, ms: Math.round(performance.now() - started), error: message },
        ...current,
      ]);
      setTab("preview");
    } finally {
      setRunning(false);
    }
  }


  const pickTable = (database: string, table: string) => {
    const qualified = database ? `${database}.${table}` : table;
    if (!sql.trim()) setSql(sqlWithTable("", qualified));
    else editor.current?.insertAtCursor(qualified);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={dialog}
        className="flex h-[92vh] w-[96vw] max-w-none flex-col gap-2 sm:max-w-none"
        onPointerDownOutside={(event) => {

          const target = event.detail.originalEvent.target;
          if (target instanceof Node && dialog.current?.contains(target)) event.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0 gap-1 pr-7">
          <DialogTitle>
            {initial ? t.editSql() : t.addSqlTable()} · {connection.name}
          </DialogTitle>
          <DialogDescription className="text-xs">{t.sqlTableHint()}</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)_auto]">
          <aside className="flex max-h-40 min-h-0 flex-col gap-2 overflow-hidden rounded-md border p-2 lg:max-h-none">
            <Input
              aria-label={translate("host:m_021291cea36f")}
              placeholder={translate("host:m_021291cea36f")}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ConnectionTree
                source={source}
                base={catalog}
                defaultOpen
                filter={filter.trim().toLocaleLowerCase()}
                active
                onSelectSource={() => undefined}
                onPick={pickTable}
              />
            </div>
          </aside>
          <div className="flex min-h-0 min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {initial ? null : (
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="warehouse-sql-name" className="text-xs whitespace-nowrap">
                    {t.tableName()}
                  </Label>
                  <Input
                    id="warehouse-sql-name"
                    className="h-8 w-56 font-mono"
                    aria-invalid={(!!name && !!nameError) || undefined}
                    value={name}
                    onChange={(e) => setName(e.target.value.trim())}
                  />
                </div>
              )}
              {name && nameError ? (
                <span className="text-destructive text-xs">{nameError}</span>
              ) : null}
              <Button
                size="sm"
                className="ml-auto"
                disabled={!sql.trim() || running}
                onClick={() => void execute()}
              >
                {running ? <Spinner /> : <Play data-icon="inline-start" />}
                {t.run()}
              </Button>
            </div>
            <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
              <ResizablePanel id="editor" defaultSize="40%" minSize="96px">
                <div
                  role="group"
                  aria-label={t.warehouseSql()}
                  className="h-full overflow-hidden rounded-md border"
                >
                  <SqlEditor
                    handle={editor}
                    value={sql}
                    dialect={dialect}
                    provider={provider}
                    runError={error}
                    onChange={setSql}
                    onSubmit={() => void execute()}
                  />
                </div>
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel id="results" defaultSize="60%" minSize="160px">
                <Tabs value={tab} onValueChange={setTab} className="flex h-full min-h-0 flex-col">
                  <div className="flex items-center gap-2">
                    <TabsList aria-label={t.resultsAndLog()} className="h-7">
                      <TabsTrigger value="preview" className="px-2 py-0 text-xs">
                        {t.dataPreview()}
                      </TabsTrigger>
                      <TabsTrigger value="columns" className="px-2 py-0 text-xs">
                        {t.columnsAndKey()}
                      </TabsTrigger>
                      <TabsTrigger value="log" className="px-2 py-0 text-xs">
                        {t.runLog()}
                      </TabsTrigger>
                    </TabsList>
                    {stale ? (
                      <span className="text-muted-foreground text-xs">{t.sqlChanged()}</span>
                    ) : null}
                  </div>
                  <TabsContent value="preview" className="min-h-0 flex-1 overflow-auto">
                    {error ? (
                      <Alert variant="destructive">
                        <AlertDescription className="text-xs break-all whitespace-pre-wrap">
                          {error}
                        </AlertDescription>
                      </Alert>
                    ) : run?.response.result ? (
                      <SqlResultGrid result={run.response.result} loading={running} />
                    ) : run?.response.hidden ? (
                      <Alert>
                        <AlertDescription className="text-xs">
                          {run.response.hidden}
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <p className="text-muted-foreground p-3 text-xs">
                        {running ? <Spinner /> : t.runHint()}
                      </p>
                    )}
                  </TabsContent>
                  <TabsContent value="columns" className="min-h-0 flex-1 overflow-auto">
                    {columns.length ? (
                      <section aria-label={t.pickKeys()} className="flex flex-col gap-1.5 p-1">
                        <p className="text-xs font-medium">{t.pickKeys()}</p>
                        <p className="text-muted-foreground text-xs">{t.pickKeysHint()}</p>
                        {columns.map((column) => (
                          <Label
                            key={column.column}
                            className="flex items-center gap-2 font-normal"
                          >
                            <Checkbox
                              checked={keys.includes(column.column)}
                              onCheckedChange={(on) =>
                                setKeys((current) =>
                                  on
                                    ? [...current, column.column]
                                    : current.filter((k) => k !== column.column),
                                )
                              }
                            />
                            <span className="figure">{column.column}</span>
                            <span className="text-muted-foreground text-xs">{column.type}</span>
                          </Label>
                        ))}
                      </section>
                    ) : (
                      <p className="text-muted-foreground p-3 text-xs">
                        {stale ? t.sqlChanged() : t.runHint()}
                      </p>
                    )}
                  </TabsContent>
                  <TabsContent value="log" className="min-h-0 flex-1 overflow-auto">
                    {log.length ? (
                      <ul
                        aria-label={t.runLog()}
                        title={t.restoreRun()}
                        className="divide-y text-xs"
                      >
                        {log.map((entry, index) => (
                          <li key={index}>
                            <button
                              type="button"
                              className="hover:bg-accent flex w-full items-start gap-2 px-2 py-1.5 text-left"
                              onClick={() => {
                                if (!editor.current?.replaceAll(entry.sql)) setSql(entry.sql);
                              }}
                            >
                              {entry.error ? (
                                <CircleAlert className="text-destructive mt-0.5 size-3.5 shrink-0" />
                              ) : (
                                <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                              )}
                              <span className="text-muted-foreground shrink-0 tabular-nums">
                                {entry.at.toLocaleTimeString()}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-mono">
                                  {entry.sql.replace(/\s+/g, " ")}
                                </span>
                                <span
                                  className={
                                    entry.error ? "text-destructive" : "text-muted-foreground"
                                  }
                                >
                                  {entry.error ??
                                    t.runSummary(entry.rows ?? 0, entry.columns ?? 0, entry.ms)}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-muted-foreground p-3 text-xs">{t.noRuns()}</p>
                    )}
                  </TabsContent>
                </Tabs>
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
          <FunctionReference
            dialect={dialect}
            className="hidden lg:flex"
            onInsert={(text) => editor.current?.insertAtCursor(text)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button
            disabled={!columns.length || !keys.length || !!nameError || running}
            onClick={() =>
              run &&
              onDone({
                sql: run.sql,
                name,
                columns,

                primary_key: columns.map((c) => c.column).filter((c) => keys.includes(c)),
              })
            }
          >
            {initial ? t.apply() : t.addToModel()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
