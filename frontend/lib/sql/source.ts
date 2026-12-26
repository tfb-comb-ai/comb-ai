import type { ConnectionSpec, ConnectionSummary, SqlHistoryEntry } from "@/lib/contracts.gen";
import type { AnalyzeOptions } from "./context";

export type ConnectionKind = ConnectionSpec["kind"];


export type SqlDialect =
  | "duckdb"
  | "postgresql"
  | "mysql"
  | "doris"
  | "starrocks"
  | "hive"
  | "spark"
  | "impala"
  | "clickhouse"
  | "oracle"
  | "sqlserver";


export function lexicalOptions(dialect: SqlDialect): AnalyzeOptions {
  const stringQuotes = ["mysql", "doris", "starrocks", "hive", "spark", "impala"].includes(dialect);
  const postgres = dialect === "postgresql" || dialect === "duckdb";
  return {
    brackets: dialect === "sqlserver",
    backslashEscapes: stringQuotes || dialect === "clickhouse",
    doubleQuotedStrings: stringQuotes,
    hashComments: dialect === "mysql",
    spaceAfterDashes: dialect === "mysql",
    escapedStringPrefixes: postgres,
    dollarQuotedStrings: postgres,
    nestedComments: postgres || dialect === "doris",
  };
}

export const ENGINE_NAME: Record<SqlDialect, string> = {
  duckdb: "DuckDB",
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  doris: "Doris",
  starrocks: "StarRocks",
  hive: "Hive",
  spark: "Spark SQL",
  impala: "Impala",
  clickhouse: "ClickHouse",
  oracle: "Oracle",
  sqlserver: "SQL Server",
};





export type SqlSource =
  | { kind: "platform" }
  | {
      kind: "connection";
      id: string;
      name: string;
      connectionKind: ConnectionKind;
      defaultSchema: string;
    };

export const PLATFORM_SOURCE: SqlSource = { kind: "platform" };

export const sourceKey = (source: SqlSource): string =>
  source.kind === "platform" ? "platform" : `connection:${source.id}`;

export const sameSource = (a: SqlSource | null | undefined, b: SqlSource | null | undefined) =>
  !!a && !!b && sourceKey(a) === sourceKey(b);

export function dialectOf(source: SqlSource): SqlDialect {
  if (source.kind === "platform") return "duckdb";
  return dialectForKind(source.connectionKind);
}

export function dialectForKind(kind: ConnectionKind): SqlDialect {
  switch (kind) {
    case "postgresql":
    case "kingbase":
      return "postgresql";
    case "mysql":
    case "tidb":
      return "mysql";
    case "doris":
    case "starrocks":
      return kind;
    case "hive":
      return "hive";
    case "spark":
      return "spark";
    case "impala":
      return "impala";
    case "clickhouse":
      return "clickhouse";
    case "oracle":
      return "oracle";
    case "sqlserver":
      return "sqlserver";
    default:
      return "duckdb";
  }
}

export function toSource(summary: ConnectionSummary): SqlSource {
  return {
    kind: "connection",
    id: summary.spec.id,
    name: summary.spec.name,
    connectionKind: summary.spec.kind,
    defaultSchema: summary.spec.default_schema ?? "",
  };
}

const BACKTICK: ReadonlySet<SqlDialect> = new Set([
  "mysql",
  "doris",
  "starrocks",
  "hive",
  "spark",
  "impala",
]);


export function quoteIdent(dialect: SqlDialect, name: string): string {
  if (BACKTICK.has(dialect)) return "`" + name.replaceAll("`", "``") + "`";
  if (dialect === "sqlserver") return "[" + name.replaceAll("]", "]]") + "]";
  return '"' + name.replaceAll('"', '""') + '"';
}


const RESERVED = new Set(
  (
    "select from where group order by table user limit join on as index key values default case when " +
    "end all and or not null date time timestamp partition rank row rows range desc asc having union " +
    "left right inner outer full cross using set insert update delete into create drop alter view " +
    "database schema column primary foreign references check constraint distinct exists in is like " +
    "between interval current offset over window with"
  ).split(" "),
);





export function identText(dialect: SqlDialect, name: string): string {
  return /^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name) ? name : quoteIdent(dialect, name);
}


export function qualifiedName(dialect: SqlDialect, database: string | null, table: string): string {
  return database
    ? `${identText(dialect, database)}.${identText(dialect, table)}`
    : identText(dialect, table);
}

export interface RestoredSource {
  source: SqlSource | null;

  reason: "unknown" | "unavailable" | null;
}


export function restoreSource(
  entry: Pick<SqlHistoryEntry, "source_kind" | "connection_id">,
  sources: SqlSource[],
): RestoredSource {
  if (entry.source_kind === "platform") return { source: PLATFORM_SOURCE, reason: null };
  if (entry.source_kind === "connection" && entry.connection_id) {
    const found = sources.find((s) => s.kind === "connection" && s.id === entry.connection_id);
    return found ? { source: found, reason: null } : { source: null, reason: "unavailable" };
  }
  return { source: null, reason: "unknown" };
}
