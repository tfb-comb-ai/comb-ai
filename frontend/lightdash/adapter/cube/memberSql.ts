








const AGGREGATE: Partial<Record<string, (sql: string) => string>> = {
  sum: (sql) => `SUM(${sql})`,
  avg: (sql) => `AVG(${sql})`,
  min: (sql) => `MIN(${sql})`,
  max: (sql) => `MAX(${sql})`,
  count: (sql) => `COUNT(${sql || "*"})`,
  countDistinct: (sql) => `COUNT(DISTINCT ${sql})`,
  countDistinctApprox: (sql) => `COUNT(DISTINCT ${sql})`,
};

export function metricSql(member: { sql?: string; agg_type?: string | null }): {
  sql: string;
  compiledSql: string;
} {
  const sql = member.sql ?? "";
  const aggregate = AGGREGATE[member.agg_type ?? ""];
  return {

    sql: sql || (member.agg_type === "count" ? "*" : ""),

    compiledSql: aggregate && (sql || member.agg_type === "count") ? aggregate(sql) : sql,
  };
}
