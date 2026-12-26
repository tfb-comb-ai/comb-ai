








import {
  loadParser,
  parserFor,
  PARSER_MAX_CHARS,
  quietly,
  type ParseErrorLike,
} from "./parser-plan";
import { lexicalOptions, type SqlDialect } from "./source";
import { tokenize } from "./context";

export interface LintIssue {
  from: number;
  to: number;
  message: string;
}

function lineStarts(sql: string): number[] {
  const starts = [0];
  for (let i = 0; i < sql.length; i += 1) if (sql[i] === "\n") starts.push(i + 1);
  return starts;
}


export function parseErrorRange(
  sql: string,
  error: Pick<ParseErrorLike, "startLine" | "endLine" | "startColumn" | "endColumn">,
): { from: number; to: number } {
  const starts = lineStarts(sql);
  const offset = (line: number, column: number) => {
    const start = starts[line - 1];
    return start === undefined ? sql.length : Math.min(start + column - 1, sql.length);
  };
  const from = offset(error.startLine, error.startColumn);
  const to = Math.max(offset(error.endLine, error.endColumn), from);
  if (to > from) return { from, to };
  if (sql.length === 0) return { from: 0, to: 0 };
  return from >= sql.length ? { from: sql.length - 1, to: sql.length } : { from, to: from + 1 };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");


function findWord(
  sql: string,
  word: string,
  dialect: SqlDialect = "duckdb",
): { from: number; to: number } | null {
  const pattern = new RegExp(`(?<![\\w$])${escape(word)}(?![\\w$])`, "i");
  for (const token of tokenize(sql, lexicalOptions(dialect))) {
    if (token.type === "comment" || token.type === "string") continue;
    const match = pattern.exec(sql.slice(token.start, token.end));
    if (match)
      return { from: token.start + match.index, to: token.start + match.index + match[0].length };
  }
  return null;
}


export function locateBackendError(
  sql: string,
  message: string,
  dialect: SqlDialect = "duckdb",
): { from: number; to: number } {
  if (/at end of input/i.test(message) && sql.length) {
    const end = sql.trimEnd().length;
    return { from: Math.max(0, end - 1), to: Math.max(end, 1) };
  }
  const named = [
    ...[...message.matchAll(/"([^"]+)"/g)].map((m) => m[1]),
    ...[...message.matchAll(/with name (\S+?) does not exist/gi)].map((m) => m[1]),
  ];
  for (const name of named) {
    const found = findWord(sql, name, dialect);
    if (found) return found;
  }
  const line = /[^\n]*\S[^\n]*/.exec(sql);
  return line ? { from: line.index, to: line.index + line[0].length } : { from: 0, to: sql.length };
}


export async function syntaxIssues(
  dialect: SqlDialect,
  sql: string,
  locale: "zh_CN" | "en_US",
): Promise<LintIssue[]> {
  const name = parserFor(dialect);
  if (!name || dialect === "duckdb" || !sql.trim() || sql.length > PARSER_MAX_CHARS) return [];
  try {
    const parser = await loadParser(name);
    parser.locale = locale;
    const errors = quietly(() => parser.validate(sql));
    return errors.map((error) => ({ ...parseErrorRange(sql, error), message: error.message }));
  } catch {

    return [];
  }
}



const LINE = /line ([0-9]+)(?::([0-9]+))?/i;

const MYSQL_NEAR = /near '([^\n']*)' at line (\d+)/i;
const QUOTED = /["'`]([^"'`\n]+)["'`]/g;

function lineRange(sql: string, line: number): { from: number; to: number } | null {
  const start = lineStarts(sql)[line - 1];
  if (start === undefined) return null;
  const end = sql.indexOf("\n", start);
  return { from: start, to: end === -1 ? sql.length : end };
}


function namedIn(
  sql: string,
  message: string,
  from = 0,
  to = sql.length,
  dialect: SqlDialect = "duckdb",
) {
  for (const [, name] of message.matchAll(QUOTED)) {
    const found = findWord(sql.slice(from, to), name, dialect);
    if (found) return { from: from + found.from, to: from + found.to };
  }
  return null;
}





export function locateRunError(
  sql: string,
  message: string,
  dialect: SqlDialect = "duckdb",
): { from: number; to: number } | null {
  const near = MYSQL_NEAR.exec(message);
  if (near) {
    const line = lineRange(sql, Number(near[2]));
    if (line) {
      const index = near[1] ? sql.indexOf(near[1], line.from) : -1;
      return index >= 0 ? { from: index, to: index + near[1].length } : line;
    }
  }
  const at = LINE.exec(message);
  if (at) {
    const line = lineRange(sql, Number(at[1]));
    if (line) {
      if (at[2] !== undefined) {
        const from = Math.min(line.from + Number(at[2]), line.to);
        const word = /^(?:[\w$]+|\S)/.exec(sql.slice(from, line.to));
        if (word) return { from, to: from + word[0].length };
      }
      return namedIn(sql, message, line.from, line.to, dialect) ?? line;
    }
  }
  return namedIn(sql, message, 0, sql.length, dialect);
}
