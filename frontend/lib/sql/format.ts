import { format, type SqlLanguage } from "sql-formatter";
import type { SqlDialect } from "./source";


const LANGUAGE: Record<SqlDialect, SqlLanguage> = {
  duckdb: "duckdb",
  postgresql: "postgresql",
  mysql: "mysql",
  doris: "mysql",
  starrocks: "mysql",
  hive: "hive",
  spark: "spark",
  impala: "hive",
  clickhouse: "clickhouse",
  oracle: "plsql",
  sqlserver: "transactsql",
};


export function formatSql(sql: string, dialect: SqlDialect, tabWidth = 2): string {
  return format(sql, { language: LANGUAGE[dialect], keywordCase: "upper", tabWidth });
}
