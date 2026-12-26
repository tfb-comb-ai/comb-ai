"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useMemo, useRef, useState } from "react";
import type { GroupImperativeHandle, Layout } from "react-resizable-panels";
import { ArrowRight, Layers, Maximize2, Minimize2, Play } from "lucide-react";
import { PanelLeftClose, PanelLeftOpen, WandSparkles } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/animate-ui/components/radix/tabs";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SqlEditor, type SqlEditorHandle } from "@/components/sql/editor";
import { FunctionReference } from "@/components/sql/functions";
import type {
  DatasetColumn,
  DatasetSpec,
  DatasetTableEntry,
  SqlDataset,
  SqlSource,
} from "@/lib/contracts.gen";
import { StorageStep, type StorageChoice } from "@/components/datasets/storage-step";
import { builderStorage, initialStorage } from "@/lib/table-mode";
import { sqlInputCandidates, type CollectionIssue } from "@/lib/dataset-collection-form";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useConnections } from "@/lib/hooks";
import { ColumnPreview } from "@/components/sql/column-preview";
import { SourceSelect } from "@/components/sql/source-select";
import { CatalogGroup, CatalogTable, SqlTableBrowser } from "@/components/sql/table-browser";
import { resolveSqlBindings, sqlWithTable, type SqlCatalogEntry } from "@/lib/sql-bindings";
import { cachedProvider, connectionFetchers } from "@/lib/sql/schema-provider";
import {
  PLATFORM_SOURCE,
  dialectOf,
  qualifiedName,
  sameSource,
  toSource,
  type SqlSource as Source,
} from "@/lib/sql/source";
import { SqlRunLog } from "./sql-run-log";
import { SqlAssistantDialog, type AssistantOption } from "./sql-assistant-dialog";








export function SqlBuilder({
  open,
  onOpenChange,
  entry,
  tables,
  datasets,
  catalog,
  catalogComplete = true,
  catalogErrors = [],
  onChange,
  onRename,
  onRun,
  onDone,
  onCancel,
  running,
  status,
  issues,
  onGoToTable,
  preview,
  collectionId,
  canRun = true,
  runError = null,
  deployed = false,
  resultColumns = null,
  onSetup,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry: DatasetTableEntry;
  tables: DatasetTableEntry[];
  datasets: DatasetSpec[];

  catalog: SqlCatalogEntry[];
  catalogComplete?: boolean;
  catalogErrors?: string[];
  onChange: (source: SqlSource) => void;
  onRename: (name: string) => void;
  onRun: () => void;
  onDone: () => void;
  onCancel: () => void;
  running: boolean;
  status: "idle" | "running" | "ok" | "failed";
  issues: CollectionIssue[];

  onGoToTable: (tableId: string) => void;

  preview: React.ReactNode;

  collectionId: string;
  canRun?: boolean;

  runError?: string | null;

  deployed?: boolean;

  resultColumns?: DatasetColumn[] | null;

  onSetup?: (patch: Partial<DatasetTableEntry>) => Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();
  const [resultsFullscreen, setResultsFullscreen] = useState(false);
  const [resultTab, setResultTab] = useState("preview");
  const [tablesOpen, setTablesOpen] = useState(true);
  const [assistantOpen, setAssistantOpen] = useState(false);

  const [step, setStep] = useState<"query" | "storage">("query");
  const [choice, setChoice] = useState<StorageChoice>(() => ({
    storage_mode: initialStorage(entry),
    grain: entry.grain ?? [],
  }));

  const { options, mode } = builderStorage(entry, choice.storage_mode);
  const storageStep = step === "storage" && !!resultColumns;
  const next = () => {
    if (!resultColumns || !onSetup) return onDone();

    setChoice((c) => ({
      ...c,
      grain: c.grain.filter((key) => resultColumns.some((col) => col.column === key)),
    }));
    setStep("storage");
  };
  const [finishing, setFinishing] = useState(false);
  const finish = async () => {
    if (resultColumns && onSetup) {
      if (!mode) return;

      const before = new Map((entry.columns ?? []).map((c) => [c.column, c]));
      setFinishing(true);
      await onSetup({
        storage_mode: mode,
        readiness: mode === "query_ref" ? "ready" : "never_refreshed",
        grain: choice.grain,
        columns: resultColumns.map((c) => ({
          ...c,
          label: c.label || before.get(c.column)?.label,
          description: c.description || before.get(c.column)?.description,

          nullable: choice.grain.includes(c.column) ? false : c.nullable,
        })),
      }).finally(() => setFinishing(false));
    }
    onDone();
  };
  const dialog = useRef<HTMLDivElement | null>(null);
  const panels = useRef<GroupImperativeHandle | null>(null);
  const previousLayout = useRef<Layout | null>(null);
  const pendingBindings = useRef(false);
  const editor = useRef<SqlEditorHandle>(null);
  const toggleResultsFullscreen = () => {
    if (resultsFullscreen) {
      if (previousLayout.current) panels.current?.setLayout(previousLayout.current);
    } else {
      previousLayout.current = panels.current?.getLayout() ?? null;
      panels.current?.setLayout({ editor: 0, results: 100 });
      setResultTab("preview");
    }
    setResultsFullscreen(!resultsFullscreen);
  };

  const source = entry.source as SqlSource;
  const connections = useConnections();

  const sources = useMemo<Source[]>(
    () => [
      PLATFORM_SOURCE,
      ...(connections.data ?? []).filter((item) => item.spec.enabled !== false).map(toSource),
    ],
    [connections.data],
  );
  const context = source.query_context ?? null;
  const selected: Source | null = context
    ? (sources.find((item) => item.kind === "connection" && item.id === context.connection_id) ??
      null)
    : PLATFORM_SOURCE;
  const schema = context?.schema_name ?? "";
  const dialect = selected ? dialectOf(selected) : "duckdb";
  const platform = selected?.kind === "platform";

  const missing = !!context && !selected && !!connections.data;


  const ready = catalogComplete;
  const openedSql = useRef(source.sql);
  const bound = source.inputs?.length ?? 0;
  const reuseBindings = source.sql === openedSql.current && bound > 0 && !pendingBindings.current;
  const bindings =
    platform && ready && !reuseBindings
      ? resolveSqlBindings(source.sql, catalog)
      : { inputs: source.inputs ?? [], ambiguous: [] };
  const { ambiguous } = bindings;
  const shaped = (next: Source, schemaName: string, sql: string): SqlSource =>
    next.kind === "connection"
      ? {
          kind: "sql",
          sql,
          inputs: [],
          query_context: { connection_id: next.id, schema_name: schemaName },
        }
      : {
          kind: "sql",
          sql,
          inputs: ready ? resolveSqlBindings(sql, catalog).inputs : (source.inputs ?? []),
          query_context: null,
        };
  const provider = useMemo(
    () =>
      selected?.kind === "connection"
        ? cachedProvider(connectionFetchers(selected.id, api.get), schema || selected.defaultSchema)
        : undefined,
    [selected, schema],
  );
  const runnable =
    canRun &&
    !!selected &&
    (!platform || ((ready || reuseBindings) && bound > 0 && !ambiguous.length)) &&
    !!source.sql.trim() &&
    !running;

  useEffect(() => {
    if (!platform || !ready || reuseBindings) return;
    pendingBindings.current = false;
    const next = shaped(PLATFORM_SOURCE, "", source.sql);
    if (JSON.stringify(next.inputs) !== JSON.stringify(source.inputs ?? [])) onChange(next);
  });
  const write = (sql: string) => {

    if (!selected) return onChange({ ...source, sql });
    if (platform && !ready) pendingBindings.current = true;
    onChange(shaped(selected, schema, sql));
  };
  const choose = (next: Source, schemaName = "", sql = source.sql) => {
    pendingBindings.current = true;
    onChange(shaped(next, schemaName, sql));
  };

  const insertTable = (next: Source, name: string) => {
    if (!sameSource(next, selected)) choose(next, "", sqlWithTable(source.sql, name));
    else if (!source.sql.trim()) write(sqlWithTable("", name));
    else editor.current?.insertAtCursor(name);
  };
  const pickTable = (next: Source, database: string | null, table: string) =>
    insertTable(
      next,
      qualifiedName(
        dialectOf(next),

        next.kind === "platform" ? null : database,
        table,
      ),
    );
  const platformDatasets = useMemo<SqlDataset[]>(
    () =>
      datasets.map((asset) => ({
        name: asset.table ?? asset.id,
        label: asset.name,
        source_id: asset.id,
        columns: asset.columns.map((column) => ({
          name: column.column,
          type: column.type,
          label: column.label,
          description: column.description,
        })),
      })),
    [datasets],
  );


  const assistantOptions = useMemo<AssistantOption[]>(
    () => [
      ...sqlInputCandidates(tables, entry.id).map(({ table, disabled, reason }) => ({
        key: `entry:${table.id}`,
        label: table.name,
        group: "entry" as const,
        input: { table: table.name },
        columns: table.columns ?? [],
        disabled,
        reason,
      })),
      ...datasets.map((asset) => ({
        key: `asset:${asset.id}`,
        label: asset.name,
        group: "asset" as const,
        input: {
          database: null,
          table: asset.table ?? asset.id,
        },
        columns: asset.columns,
      })),
    ],
    [tables, datasets, entry.id],
  );

  const insertGenerated = (sql: string) => {
    if (!source.sql.trim()) write(sql);
    else editor.current?.insertAtCursor(sql);
  };



  const close = () => {
    onCancel();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        ref={dialog}
        className={cn(
          "sql-preparation-workspace flex h-[92vh] w-[96vw] max-w-none flex-col gap-2 sm:max-w-none",
          resultsFullscreen && "h-dvh w-screen rounded-none p-2",
        )}
        showCloseButton={!resultsFullscreen}
        onPointerDownOutside={(event) => {

          const target = event.detail.originalEvent.target;
          if (target instanceof Node && dialog.current?.contains(target)) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (resultsFullscreen) {
            event.preventDefault();
            toggleResultsFullscreen();
          }
        }}
      >
        <DialogHeader
          data-slot="workspace-toolbar"
          className={cn("shrink-0 gap-1 pr-7", resultsFullscreen && "sr-only")}
        >
          <DialogTitle>{translate("host:m_87fc2adf6b24")}</DialogTitle>
          <DialogDescription className="text-xs">

{" "}
            {translate("host:m_f9d0e564c340")}
            <strong>{translate("host:m_32ec819bff77")}</strong>
            {translate("host:m_41a61a17522d")}{" "}
          </DialogDescription>
        </DialogHeader>
        {storageStep && resultColumns ? (
          <StorageStep
            entry={entry}
            options={options}
            columns={resultColumns}
            value={{ ...choice, storage_mode: mode }}
            onChange={setChoice}
          />
        ) : null}
        <div
          className={cn(
            "grid min-h-0 flex-1 grid-cols-1 gap-3",

            storageStep && "hidden",
            resultsFullscreen
              ? "grid-rows-1"
              : tablesOpen
                ? "grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)_auto] lg:grid-rows-1"
                : "grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_auto] lg:grid-rows-1",
          )}
        >
          <aside
            data-slot="workspace-panel"
            data-panel-kind="resources"
            className={cn(
              "flex max-h-32 min-h-0 flex-col gap-2 overflow-hidden rounded-md border p-2 lg:max-h-none",
              resultsFullscreen && "hidden",
              !tablesOpen && "lg:hidden",
            )}
          >

            <SqlTableBrowser
              source={selected}
              sources={sources}
              platformDatasets={platformDatasets}
              onSelectSource={(next) => !sameSource(next, selected) && choose(next)}
              onPickTable={pickTable}
            >
              {(filter) =>
                tables.length > 1 && (
                  <CatalogGroup
                    title={translate("host:m_a895a53c2e91")}
                    icon={Layers}
                    forceOpen={Boolean(filter)}
                  >
                    {sqlInputCandidates(tables, entry.id)
                      .filter(({ table }) => table.name.toLocaleLowerCase().includes(filter))
                      .map(({ table, disabled, reason }) => {
                        const columns = (table.columns ?? []).map((column) => ({
                          name: column.column,
                          type: column.type,
                          label: column.label,
                          description: column.description,
                        }));
                        return (
                          <ColumnPreview
                            key={table.id}
                            name={table.name}
                            source={translate("host:m_a68d4de11b9e")}
                            closeOnSelect
                            columns={columns}
                            queryKey={["sql-draft-columns", table.id, table.columns]}
                            load={async () => ({ columns, rows: [] })}
                            sampleNote={translate("host:m_3ee19a111f5d")}
                          >
                            <button
                              type="button"
                              className="w-full disabled:cursor-not-allowed disabled:opacity-50"
                              disabled={disabled}
                              title={reason}
                              aria-label={translate("host:m_7306c9fc44e6", { v0: table.name })}

                              onClick={() => insertTable(PLATFORM_SOURCE, table.name)}
                            >
                              <CatalogTable name={table.name} />
                            </button>
                          </ColumnPreview>
                        );
                      })}
                  </CatalogGroup>
                )
              }
            </SqlTableBrowser>
          </aside>
          <main className="flex min-h-0 min-w-0 flex-col gap-1">
            <div
              className={cn(
                "flex shrink-0 flex-wrap items-center gap-2",
                resultsFullscreen && "hidden",
              )}
            >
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
              <span className="text-muted-foreground shrink-0 text-xs">
                {translate("host:m_fb93bac46be1")}
              </span>
              <Input
                aria-label={translate("host:m_fb93bac46be1")}
                className="h-7 w-56"
                value={entry.name}
                onChange={(event) => onRename(event.target.value)}
              />
              <SourceSelect
                sources={sources}
                value={selected}
                onChange={(next) => !sameSource(next, selected) && choose(next)}
                schema={schema}
                onSchemaChange={(name) => selected && choose(selected, name)}
                disabled={running}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!platform || running}
                title={
                  platform
                    ? undefined
                    : translate("common:codeRepo.datasetEditor.assistantPlatformOnly")
                }
                onClick={() => setAssistantOpen(true)}
              >
                <WandSparkles data-icon="inline-start" />
                {translate("common:codeRepo.datasetEditor.assistant")}
              </Button>
            </div>
            <ResizablePanelGroup
              orientation="vertical"
              groupRef={panels}
              disabled={resultsFullscreen}
            >
              <ResizablePanel id="editor" defaultSize="30%" minSize="96px" collapsible>
                <div
                  data-testid="sql-editor-pane"
                  className="flex h-full min-h-0 flex-col gap-1"
                  inert={resultsFullscreen}
                >
                  <div
                    data-slot="workspace-cell"
                    data-cell-kind="sql"
                    className="min-h-0 flex-1 overflow-hidden rounded-md border"
                  >
                    <SqlEditor
                      handle={editor}
                      value={source.sql}
                      dialect={dialect}
                      runError={runError}
                      provider={provider}
                      tables={Object.fromEntries(
                        (source.inputs ?? []).map((item) => [
                          item.alias,
                          (item.table_id
                            ? tables.find((table) => table.id === item.table_id)?.columns
                            : datasets.find((d) => d.id === item.table_asset_id)?.columns
                          )?.map((column) => column.column) ?? [],
                        ]),
                      )}
                      onSubmit={() => runnable && onRun()}
                      onChange={write}
                    />
                  </div>
                  {ambiguous.length > 0 && (
                    <Alert variant="destructive" className="shrink-0">
                      <AlertDescription>

                        {ambiguous.map((item) => (
                          <p key={item.name}>
                            {translate("common:datasets.sqlContext.ambiguous", {
                              table: localizedRecordField(item, "name", uiLocale),
                              origins: item.origins.join("、"),
                            })}
                          </p>
                        ))}
                      </AlertDescription>
                    </Alert>
                  )}
                  {missing && (
                    <Alert variant="destructive" className="shrink-0">
                      <AlertDescription>
                        {translate("common:datasets.sqlContext.missingConnection")}
                      </AlertDescription>
                    </Alert>
                  )}
                  {platform && !ready && (
                    <Alert variant={catalogErrors.length ? "destructive" : "default"}>
                      <AlertDescription>
                        {catalogErrors.length
                          ? catalogErrors.join("\n")
                          : translate("common:datasets.preview.catalogLoading")}
                      </AlertDescription>
                    </Alert>
                  )}
                  {issues.length > 0 && (
                    <Alert variant="destructive" className="shrink-0">
                      <AlertDescription className="flex flex-col gap-1">



                        {issues.some((issue) => issue.tableId && issue.tableId !== entry.id) && (
                          <p>{translate("host:m_8a560e09c229")}</p>
                        )}
                        <ul className="list-inside list-disc">
                          {issues.map((issue, index) => (
                            <li key={index}>
                              {issue.text}
                              {issue.tableId && issue.tableId !== entry.id && (
                                <Button
                                  variant="link"
                                  size="sm"
                                  className="h-auto px-1 py-0"
                                  onClick={() => onGoToTable(issue.tableId)}
                                >
                                  {" "}
                                  {translate("host:m_a7e9f67714ed")}{" "}
                                </Button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              </ResizablePanel>
              <ResizableHandle
                withHandle
                aria-label={translate("common:datasets.sqlLayout.resize")}
                className={cn("my-1", resultsFullscreen && "hidden")}
              />
              <ResizablePanel id="results" defaultSize="70%" minSize="180px">
                <Tabs
                  value={resultTab}
                  onValueChange={setResultTab}
                  className="flex h-full min-h-0 flex-col gap-1"
                  data-testid="sql-results-pane"
                >
                  <div className="flex h-7 shrink-0 items-center gap-2">
                    <TabsList
                      variant="line"
                      className={cn(
                        "shrink-0 p-0 group-data-horizontal/tabs:h-7",
                        resultsFullscreen && "hidden",
                      )}
                      aria-label={translate("host:m_0826a3639965")}
                    >

                      <TabsTrigger
                        value="preview"
                        className="px-2 py-0 text-xs"
                        title={translate("common:codeRepo.datasetEditor.previewHint")}
                      >
                        {translate("host:m_fb4d1d8271e5")}
                      </TabsTrigger>
                      <TabsTrigger value="log" className="px-2 py-0 text-xs">
                        {translate("host:m_17337902d692")}
                      </TabsTrigger>
                    </TabsList>
                    {resultsFullscreen && (
                      <span className="text-xs font-medium">
                        {translate("host:m_fb4d1d8271e5")}
                      </span>
                    )}
                    <span
                      className={cn(
                        "text-muted-foreground ml-auto min-w-0 truncate text-[11px]",
                        resultsFullscreen && "invisible",
                      )}
                      data-testid="sql-engine"
                      title={
                        selected?.kind === "connection"
                          ? translate("common:datasets.sqlEngine.direct", { name: selected.name })
                          : selected
                            ? translate("common:datasets.sqlEngine.local")
                            : undefined
                      }
                    >
                      {selected?.kind === "connection"
                        ? translate("common:datasets.sqlLayout.direct", { name: selected.name })
                        : selected
                          ? translate("common:datasets.sqlLayout.local")
                          : translate("common:datasets.sqlLayout.unselected")}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={translate(
                        resultsFullscreen
                          ? "common:datasets.sqlLayout.exitFullscreen"
                          : "common:datasets.sqlLayout.fullscreen",
                      )}
                      title={translate(
                        resultsFullscreen
                          ? "common:datasets.sqlLayout.exitFullscreen"
                          : "common:datasets.sqlLayout.fullscreen",
                      )}
                      onClick={toggleResultsFullscreen}
                    >
                      {resultsFullscreen ? <Minimize2 /> : <Maximize2 />}
                    </Button>
                  </div>
                  <TabsContent
                    data-slot="workspace-cell"
                    data-cell-kind="results"
                    value="preview"
                    forceMount
                    className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border p-1.5 data-[state=inactive]:hidden"
                  >

                    {preview}
                  </TabsContent>
                  <TabsContent
                    data-slot="workspace-cell"
                    data-cell-kind="log"
                    value="log"
                    className="flex min-h-0 flex-1 flex-col overflow-auto rounded-md border p-1.5"
                  >
                    <SqlRunLog collectionId={collectionId} tableId={entry.id} deployed={deployed} />
                  </TabsContent>
                </Tabs>
              </ResizablePanel>
            </ResizablePanelGroup>
          </main>

          <FunctionReference
            dialect={dialect}
            onInsert={(text) => editor.current?.insertAtCursor(text)}
            className={cn("rounded-md border", resultsFullscreen ? "hidden" : "hidden lg:flex")}
          />
        </div>
        <div
          data-slot="workspace-statusbar"
          className={cn(
            "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t pt-2",
            resultsFullscreen && "hidden",
          )}
        >
          <Button variant="ghost" onClick={close}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          {storageStep ? (
            <>
              <Button variant="outline" onClick={() => setStep("query")}>
                {translate("host:m_da336fdc0dbd")}
              </Button>
              <Button disabled={finishing || !mode} onClick={() => void finish()}>
                {translate("host:m_c0b3fbff51cc")}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant={status === "ok" ? "outline" : "default"}
                disabled={!runnable}
                title={platform && bound === 0 ? translate("host:m_6de77828e897") : undefined}
                onClick={onRun}
              >
                {running ? <Spinner /> : <Play data-icon="inline-start" />}
                {status === "ok"
                  ? translate("host:m_d29a4134309a")
                  : translate("host:m_75b269496f69")}
                <kbd className="text-muted-foreground ml-1.5 text-xs">⌘↵</kbd>
              </Button>

              <Button disabled={canRun && status !== "ok"} onClick={next}>
                {" "}
                {translate("host:m_acfc4e74a650")} <ArrowRight data-icon="inline-end" />
              </Button>
            </>
          )}
        </div>
      </DialogContent>
      <SqlAssistantDialog
        open={assistantOpen}
        onOpenChange={setAssistantOpen}
        options={assistantOptions}
        onInsert={insertGenerated}
      />
    </Dialog>
  );
}
