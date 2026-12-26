




import { lexicalOptions, type SqlDialect } from "./source";
import {
  caretWord,
  collectTables,
  insideLiteral,
  resolveQualifier,
  statementTokens,
  tokenize,
  type AnalyzeOptions,
  type CompletionPlan,
  type Suggestion,
  type SqlTableRef,
} from "./context";

export type ParserName = "hive" | "spark" | "impala" | "mysql" | "postgresql";


export function parserFor(dialect: SqlDialect): ParserName | null {
  switch (dialect) {
    case "hive":
    case "spark":
    case "impala":
    case "mysql":
    case "postgresql":
      return dialect;
    case "duckdb":
      return "postgresql";
    case "doris":
    case "starrocks":
      return "mysql";
    default:
      return null;
  }
}

export interface ParserFindings {

  types: string[];
  hasKeywords: boolean;

  tables: SqlTableRef[] | null;
}


export function toCaret(sql: string, offset: number) {
  const before = sql.slice(0, offset);
  return {
    lineNumber: before.split("\n").length,
    column: offset - (before.lastIndexOf("\n") + 1) + 1,
  };
}


export function planFromParser(
  sql: string,
  offset: number,
  found: ParserFindings,
  options: AnalyzeOptions = {},
): CompletionPlan | null {
  const all = tokenize(sql, options);
  if (insideLiteral(all, offset)) return { suggest: [], prefix: "", inQuote: "" };
  const stmt = statementTokens(all, offset);
  const { prefix, inQuote, qualifier } = caretWord(stmt, offset);
  const types = new Set(found.types);


  const tables = found.tables?.length ? found.tables : collectTables(stmt);
  const suggest: Suggestion[] = [];

  if (types.has("database") && qualifier.length === 0) suggest.push({ type: "database" });
  if (types.has("table") || types.has("view")) {
    if (qualifier.length)
      suggest.push({ type: "table", database: qualifier[qualifier.length - 1] });
    else suggest.push({ type: "database" }, { type: "table", database: null });
  }
  if (types.has("column")) {
    if (qualifier.length === 0) {
      suggest.push({
        type: "column",
        refs: tables.map((t) => ({ database: t.database, table: t.table })),
      });
    } else {
      const refs = resolveQualifier(qualifier, tables);
      if (refs) suggest.push({ type: "column", refs });
    }
  }
  if (types.has("function") && qualifier.length === 0) suggest.push({ type: "function" });
  if (found.hasKeywords && qualifier.length === 0) suggest.push({ type: "keyword" });


  const unique = suggest.filter(
    (s, i) => suggest.findIndex((o) => JSON.stringify(o) === JSON.stringify(s)) === i,
  );
  return unique.length ? { suggest: unique, prefix, inQuote } : null;
}


interface ParserLike {
  getSuggestionAtCaretPosition(
    sql: string,
    caret: { lineNumber: number; column: number },
  ): { syntax?: { syntaxContextType: string }[]; keywords?: string[] } | null;
  getAllEntities(
    sql: string,
    caret?: { lineNumber: number; column: number },
  ): { entityContextType: string; text: string; _alias?: { text: string } | null }[] | null;

  validate(sql: string): ParseErrorLike[];
  locale: "zh_CN" | "en_US";
}


export interface ParseErrorLike {
  startLine: number;
  endLine: number;
  startColumn: number;
  endColumn: number;
  message: string;
}

const loaders: Record<ParserName, () => Promise<ParserLike>> = {
  hive: async () => new (await import("dt-sql-parser/dist/parser/hive")).HiveSQL(),
  spark: async () => new (await import("dt-sql-parser/dist/parser/spark")).SparkSQL(),
  impala: async () => new (await import("dt-sql-parser/dist/parser/impala")).ImpalaSQL(),
  mysql: async () => new (await import("dt-sql-parser/dist/parser/mysql")).MySQL(),
  postgresql: async () => new (await import("dt-sql-parser/dist/parser/postgresql")).PostgreSQL(),
};
const instances = new Map<ParserName, Promise<ParserLike>>();
export function loadParser(name: ParserName): Promise<ParserLike> {
  let pending = instances.get(name);
  if (!pending) {
    pending = loaders[name]();
    instances.set(name, pending);


    pending.catch(() => instances.delete(name));
  }
  return pending;
}


export function quietly<T>(run: () => T): T {
  const original = console.error;
  console.error = () => {};
  try {
    return run();
  } finally {
    console.error = original;
  }
}

const unquote = (part: string) => part.replace(/^[`"[]|[`"\]]$/g, "");








export const PARSER_MAX_CHARS = 20_000;

export async function planWithParser(
  dialect: SqlDialect,
  sql: string,
  offset: number,
  options: AnalyzeOptions = lexicalOptions(dialect),
): Promise<CompletionPlan | null> {
  if (insideLiteral(tokenize(sql, options), offset))
    return { suggest: [], prefix: "", inQuote: "" };
  const name = parserFor(dialect);
  if (!name) return null;
  if (sql.length > PARSER_MAX_CHARS) return null;
  try {
    const parser = await loadParser(name);
    const caret = toCaret(sql, offset);
    const found = quietly((): ParserFindings | null => {
      const suggestion = parser.getSuggestionAtCaretPosition(sql, caret);
      if (!suggestion?.syntax?.length) return null;
      let tables: SqlTableRef[] | null = null;
      try {
        const entities = parser.getAllEntities(sql, caret);
        if (entities)
          tables = entities
            .filter((e) => e.entityContextType === "table")
            .map((e) => {
              const parts = e.text.split(".").map(unquote);
              return {
                database: parts.length >= 2 ? parts[parts.length - 2] : null,
                table: parts[parts.length - 1],
                alias: e._alias?.text ?? "",
              };
            });
      } catch {

      }
      return {
        types: suggestion.syntax.map((s) => s.syntaxContextType),
        hasKeywords: (suggestion.keywords?.length ?? 0) > 0,
        tables,
      };
    });
    return found ? planFromParser(sql, offset, found, options) : null;
  } catch {
    return null;
  }
}
