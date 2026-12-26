"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { ChevronRight, Database, HardDrive, Plug, Table2 } from "lucide-react";

import {
  ColumnPreview,
  loadConnectionTable,
  loadSqlTableSample,
} from "@/components/sql/column-preview";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { SqlDataset, TableRef } from "@/lib/contracts.gen";
import { formatCount } from "@/lib/format";
import {
  useCatalogSchemas,
  useCatalogTables,
  useConnectionSchemas,
  useConnectionTables,
} from "@/lib/hooks";
import { PLATFORM_SOURCE, sameSource, type SqlSource } from "@/lib/sql/source";
import { schemaSearchPlan } from "@/lib/sql/tree-search";

export function CatalogGroup({
  title,
  icon: Icon,
  children,
  defaultOpen = false,
  forceOpen = false,
  active = false,
  onSelect,
  onToggle,
}: {
  title: string;
  icon: typeof Database;
  children: React.ReactNode;
  defaultOpen?: boolean;
  forceOpen?: boolean;
  active?: boolean;
  onSelect?: () => void;

  onToggle?: (open: boolean) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open || forceOpen}
        className={`hover:bg-accent flex w-full items-center gap-1.5 rounded px-1.5 py-1.5 text-left text-xs font-medium ${active ? "bg-primary/10 text-primary" : ""}`}
        onClick={() => {
          const next = onSelect && !active ? true : !open;
          setOpen(next);
          onToggle?.(next);
          onSelect?.();
        }}
      >
        <ChevronRight
          className={`size-3.5 shrink-0 transition-transform ${open || forceOpen ? "rotate-90" : ""}`}
        />
        <Icon className="text-muted-foreground size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{title}</span>
      </button>
      {(open || forceOpen) && <div className="space-y-0.5 pl-5">{children}</div>}
    </div>
  );
}

export function CatalogTable({ name, detail }: { name: string; detail?: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="hover:bg-accent flex min-w-0 items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs">
      <Table2 className="text-muted-foreground size-3.5 shrink-0" />
      <span className="figure min-w-0 flex-1 truncate" title={name}>
        {name}
      </span>
      {detail}
    </div>
  );
}

function PlatformTree({
  datasets,
  filter,
  active,
  onSelectSource,
  onPick,
}: {
  datasets: SqlDataset[];
  filter: string;
  active: boolean;
  onSelectSource: () => void;
  onPick: (database: string, table: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const shown = datasets.filter((d) => d.name.toLocaleLowerCase().includes(filter));
  return (
    <CatalogGroup
      title={translate("host:m_4ad069a856e0", { v0: datasets.length })}
      icon={HardDrive}
      defaultOpen
      forceOpen={Boolean(filter)}
      active={active}
      onSelect={onSelectSource}
    >
      {shown.map((dataset) => (
        <ColumnPreview
          key={`${dataset.name}.${dataset.source_id}`}
          name={dataset.name}
          label={dataset.label}
          columns={dataset.columns}
          queryKey={["sql-table-sample", null, dataset.name]}
          load={() => loadSqlTableSample(dataset.name, null, null)}
        >
          <button
            type="button"
            className="w-full"
            aria-label={translate("host:m_7306c9fc44e6", { v0: dataset.name })}
            onClick={() => onPick("", dataset.name)}
          >
            <CatalogTable
              name={dataset.name}
              detail={
                (dataset.conflict_with ?? []).length ? (
                  <span
                    className="text-warning-foreground shrink-0"
                    title={translate("host:m_2b152d0266f9", {
                      v0: (dataset.conflict_with ?? []).join("、"),
                    })}
                  >
                    ⚠
                  </span>
                ) : (
                  <span className="text-muted-foreground shrink-0">
                    {dataset.columns?.length ?? 0}
                  </span>
                )
              }
            />
          </button>
        </ColumnPreview>
      ))}
      {datasets.length > 0 && shown.length === 0 && (
        <p className="text-muted-foreground p-2 text-xs">{translate("host:m_4034e355eb62")}</p>
      )}
    </CatalogGroup>
  );
}

function SchemaTables({
  source,
  base,
  schema,
  isDefault,
  filter,
  onPick,
}: {
  source: Extract<SqlSource, { kind: "connection" }>;
  base?: string;
  schema: string;
  isDefault: boolean;
  filter: string;
  onPick: (database: string, table: string) => void;
}) {
  const { locale: uiLocale } = useLocale();
  const [open, setOpen] = useState(isDefault);


  const plan = schemaSearchPlan(filter, schema, open);
  const scoped = useCatalogTables(base && plan.fetch ? base : null, schema);
  const global = useConnectionTables(!base && plan.fetch ? source.id : null, schema);
  const tables = base ? scoped : global;
  const shown = (tables.data ?? []).filter(
    (t) => plan.showAllTables || t.name.toLocaleLowerCase().includes(filter),
  );
  return (
    <CatalogGroup
      title={isDefault ? `${schema}（${translate("host:m_844b8cc8dff7")}）` : schema}
      icon={Database}
      defaultOpen={isDefault}
      forceOpen={plan.forceOpen(shown.length)}
      onToggle={setOpen}
    >
      {tables.isLoading && <Spinner className="m-2" />}
      {tables.error && (
        <p className="text-destructive p-2 text-xs">{translate("host:m_c44195bb4af9")}</p>
      )}
      {shown.slice(0, 200).map((table: TableRef) => (
        <ColumnPreview
          key={`${schema}.${table.name}`}
          name={table.name}
          source={translate("host:m_340197b81aeb", { v0: source.name, v1: schema })}
          queryKey={["connection-table", base ?? source.id, schema, table.name]}
          load={() => loadConnectionTable(source.id, table.name, schema, base)}
        >
          <button
            type="button"
            className="w-full"
            aria-label={translate("host:m_7306c9fc44e6", { v0: table.name })}
            onClick={() => onPick(schema, table.name)}
          >
            <CatalogTable
              name={table.name}
              detail={

                table.row_estimate != null ? (
                  <span className="text-muted-foreground shrink-0">
                    {formatCount(table.row_estimate)}
                  </span>
                ) : undefined
              }
            />
          </button>
        </ColumnPreview>
      ))}
      {shown.length > 200 && (
        <p className="text-muted-foreground p-2 text-xs">
          {translate("host:m_76e547a8fa54")} {shown.length} {translate("host:m_fd2aaaac046a")}
        </p>
      )}
    </CatalogGroup>
  );
}

export function ConnectionTree({
  source,
  base,
  defaultOpen = false,
  filter,
  active,
  onSelectSource,
  onPick,
}: {
  source: Extract<SqlSource, { kind: "connection" }>;

  base?: string;

  defaultOpen?: boolean;
  filter: string;
  active: boolean;
  onSelectSource: () => void;
  onPick: (database: string, table: string) => void;
}) {
  const { locale: uiLocale } = useLocale();
  const scoped = useCatalogSchemas(base && active ? base : null);
  const global = useConnectionSchemas(!base && active ? source.id : null);
  const schemas = base ? scoped : global;
  const shown = schemas.data ?? [];
  return (
    <CatalogGroup
      title={source.name}
      icon={Plug}
      active={active}
      defaultOpen={defaultOpen}
      onSelect={onSelectSource}
    >
      {active && schemas.isLoading && <Spinner className="m-2" />}
      {active && schemas.error && (
        <p className="text-destructive p-2 text-xs">{translate("host:m_01665fc78c72")}</p>
      )}
      {active &&
        shown.map((schema) => (
          <SchemaTables
            key={schema.name}
            source={source}
            base={base}
            schema={schema.name}
            isDefault={schema.is_default ?? false}
            filter={filter}
            onPick={onPick}
          />
        ))}
    </CatalogGroup>
  );
}





export function SqlTableBrowser({
  source,
  sources,
  platformDatasets,
  onSelectSource,
  onPickTable,
  children,
}: {
  source: SqlSource | null;
  sources: SqlSource[];
  platformDatasets: SqlDataset[];
  onSelectSource: (source: SqlSource) => void;
  onPickTable: (source: SqlSource, database: string | null, table: string) => void;

  children?: (filter: string) => React.ReactNode;
}) {
  const { locale: uiLocale } = useLocale();
  const [search, setSearch] = useState("");
  const filter = search.trim().toLocaleLowerCase();
  const platform = sources.find((s) => s.kind === "platform") ?? PLATFORM_SOURCE;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
      <Input
        aria-label={translate("host:m_021291cea36f")}
        placeholder={translate("host:m_021291cea36f")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {children?.(filter)}
        <PlatformTree
          datasets={platformDatasets}
          filter={filter}
          active={sameSource(source, platform)}
          onSelectSource={() => onSelectSource(platform)}
          onPick={(database, table) => onPickTable(platform, database, table)}
        />
        {sources
          .filter((s): s is Extract<SqlSource, { kind: "connection" }> => s.kind === "connection")
          .map((s) => (
            <ConnectionTree
              key={s.id}
              source={s}
              filter={filter}
              active={sameSource(source, s)}
              onSelectSource={() => onSelectSource(s)}
              onPick={(database, table) => onPickTable(s, database, table)}
            />
          ))}
      </div>
    </div>
  );
}
