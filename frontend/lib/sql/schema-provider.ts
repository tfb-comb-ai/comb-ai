import type { SchemaRef, SqlDataset, TableDetail, TableRef } from "@/lib/contracts.gen";
import {
  caretWord,
  insideLiteral,
  statementTokens,
  tokenize,
  type AnalyzeOptions,
  type CompletionPlan,
} from "./context";

export interface DatabaseEntry {
  name: string;
  isDefault: boolean;
}
export interface TableEntry {
  name: string;
  kind: "table" | "view";
  comment: string;

  conflict: boolean;
}
export interface ColumnEntry {
  name: string;
  type: string;
  comment: string;
}

export interface SchemaFetchers {
  databases(): Promise<DatabaseEntry[]>;
  tables(database: string): Promise<TableEntry[]>;
  columns(database: string, table: string): Promise<ColumnEntry[]>;
}


export interface SqlSchemaProvider extends SchemaFetchers {

  defaultDatabase(): string;
}

function memo<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) return hit;

  const pending = load().catch((error: unknown) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, pending);
  return pending;
}

export function cachedProvider(fetchers: SchemaFetchers, defaultDatabase = ""): SqlSchemaProvider {
  const databases = new Map<string, Promise<DatabaseEntry[]>>();
  const tables = new Map<string, Promise<TableEntry[]>>();
  const columns = new Map<string, Promise<ColumnEntry[]>>();
  return {
    databases: () => memo(databases, "", () => fetchers.databases()),
    tables: (database) => memo(tables, database, () => fetchers.tables(database)),
    columns: (database, table) =>

      memo(columns, JSON.stringify([database, table]), () => fetchers.columns(database, table)),
    defaultDatabase: () => defaultDatabase,
  };
}






export function tablesProvider(tables: Record<string, string[]>): SqlSchemaProvider {

  const known = new Map(Object.entries(tables));
  return cachedProvider({
    databases: async () => [],
    tables: async () =>
      [...known.keys()].map((name) => ({
        name,
        kind: "table" as const,
        comment: "",
        conflict: false,
      })),
    columns: async (_database, table) =>
      (known.get(table) ?? []).map((name) => ({ name, type: "", comment: "" })),
  });
}






export function completeKnownTable(
  plan: CompletionPlan,
  sql: string,
  offset: number,
  tableNames: readonly string[],
  options: AnalyzeOptions = {},
): CompletionPlan {
  if (plan.suggest.some((s) => s.type === "column")) return plan;
  const tokens = tokenize(sql, options);


  if (insideLiteral(tokens, offset)) return plan;
  const { qualifier, prefix, inQuote } = caretWord(statementTokens(tokens, offset), offset);
  if (qualifier.length !== 1) return plan;
  const key = qualifier[0].toLowerCase();
  const table = tableNames.find((name) => name.toLowerCase() === key);
  if (!table) return plan;
  return { suggest: [{ type: "column", refs: [{ database: null, table }] }], prefix, inQuote };
}


export function platformFetchers(datasets: SqlDataset[]): SchemaFetchers {
  const domainOf = (d: SqlDataset) => d.database ?? "main";
  return {
    databases: async () =>
      [...new Set(datasets.map(domainOf))]
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ name, isDefault: false })),
    tables: async (database) =>
      datasets
        .filter((d) => domainOf(d) === database)
        .map((d) => ({
          name: d.name,
          kind: "table" as const,

          comment: d.label ?? "",
          conflict: (d.conflict_with ?? []).length > 0,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    columns: async (database, table) => {




      const found =
        database === ""
          ? uniqueByBareName(datasets, table)
          : datasets.find((d) => domainOf(d) === database && d.name === table);
      return (found?.columns ?? []).map((c) => ({
        name: c.name,
        type: c.type,
        comment: c.label || c.description || "",
      }));
    },
  };
}

function uniqueByBareName(datasets: SqlDataset[], table: string): SqlDataset | undefined {
  const named = datasets.filter((d) => d.name.toLowerCase() === table.toLowerCase());
  return named.length === 1 ? named[0] : undefined;
}


let catalogRequests = 0;
const catalogWaiters: Array<() => void> = [];


async function catalogRequest<T>(read: () => Promise<T>): Promise<T> {
  if (catalogRequests >= 4) await new Promise<void>((resolve) => catalogWaiters.push(resolve));
  else catalogRequests++;
  try {
    return await read();
  } finally {
    const next = catalogWaiters.shift();
    if (next) next();
    else catalogRequests--;
  }
}

export async function loadConnectionCatalog(
  connectionId: string,
  get: <T>(path: string) => Promise<T>,
): Promise<{ tables: TableRef[]; errors: string[] }> {
  const base = `/connections/${encodeURIComponent(connectionId)}`;
  const schemas = await catalogRequest(() => get<SchemaRef[]>(`${base}/schemas`));
  const names = schemas.length ? schemas.map((schema) => schema.name) : [""];
  const results = await Promise.allSettled(
    names.map(async (schema) => {
      const tables = await catalogRequest(() =>
        get<TableRef[]>(`${base}/tables${schema ? `?schema=${encodeURIComponent(schema)}` : ""}`),
      );
      return tables.map((table) => ({ ...table, schema_name: table.schema_name || schema }));
    }),
  );
  const tables: TableRef[] = [];
  const errors: string[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") tables.push(...result.value);
    else
      errors.push(
        `${names[index] || connectionId}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`,
      );
  });
  return { tables, errors };
}


export function connectionFetchers(
  connectionId: string,
  get: <T>(path: string) => Promise<T>,
): SchemaFetchers {
  return catalogFetchers(`/connections/${encodeURIComponent(connectionId)}`, get);
}





export function catalogFetchers(
  base: string,
  get: <T>(path: string) => Promise<T>,
): SchemaFetchers {
  const q = (schema: string) => (schema ? `?schema=${encodeURIComponent(schema)}` : "");

  const andParam = (schema: string, param: string) => `${q(schema)}${schema ? "&" : "?"}${param}`;
  return {
    databases: async () =>
      (await get<SchemaRef[]>(`${base}/schemas`)).map((s) => ({
        name: s.name,
        isDefault: s.is_default ?? false,
      })),
    tables: async (database) =>
      (await get<TableRef[]>(`${base}/tables${q(database)}`)).map((t) => ({
        name: t.name,
        kind: t.kind ?? "table",
        comment: t.comment ?? "",
        conflict: false,
      })),



    columns: async (database, table) =>
      (
        (
          await get<TableDetail>(
            `${base}/tables/${encodeURIComponent(table)}${andParam(database, "sample=false")}`,
          )
        ).columns ?? []
      ).map((c) => ({ name: c.name, type: c.type, comment: c.comment ?? "" })),
  };
}
