







export type Suggestion =
  | { type: "database" }
  | { type: "table"; database: string | null }
  | { type: "column"; refs: { database: string | null; table: string }[] }
  | { type: "function" }
  | { type: "keyword" };

export interface CompletionPlan {
  suggest: Suggestion[];

  prefix: string;

  inQuote: string;
}

export interface SqlTableRef {
  database: string | null;
  table: string;
  alias: string;
}

export interface AnalyzeOptions {

  brackets?: boolean;
  backslashEscapes?: boolean;
  doubleQuotedStrings?: boolean;
  hashComments?: boolean;
  spaceAfterDashes?: boolean;
  escapedStringPrefixes?: boolean;
  dollarQuotedStrings?: boolean;
  nestedComments?: boolean;
}

export interface Token {
  type:
    | "word"
    | "quoted"
    | "dot"
    | "comma"
    | "open"
    | "close"
    | "semi"
    | "comment"
    | "string"
    | "other";

  text: string;
  start: number;
  end: number;

  closed: boolean;

  quote: string;
}

const WORD_START = /[A-Za-z_\u0080-\uFFFF]/;
const WORD_PART = /[A-Za-z0-9_$\u0080-\uFFFF]/;

function scanQuoted(sql: string, from: number, close: string, backslashEscapes = false) {
  let text = "";
  let j = from + 1;
  while (j < sql.length) {
    if (backslashEscapes && sql[j] === "\\" && j + 1 < sql.length) {
      text += sql[j + 1];
      j += 2;
      continue;
    }
    if (sql[j] === close) {
      if (sql[j + 1] === close) {
        text += close;
        j += 2;
        continue;
      }
      return { end: j + 1, closed: true, text };
    }
    text += sql[j];
    j++;
  }
  return { end: sql.length, closed: false, text };
}

export function tokenize(sql: string, options: AnalyzeOptions = {}): Token[] {
  const tokens: Token[] = [];
  const n = sql.length;
  const push = (
    type: Token["type"],
    text: string,
    start: number,
    end: number,
    closed = true,
    quote = "",
  ) => tokens.push({ type, text, start, end, closed, quote });
  let i = 0;
  while (i < n) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (
      (ch === "-" &&
        sql[i + 1] === "-" &&
        (!options.spaceAfterDashes || /[\s\u0000-\u001f]/.test(sql[i + 2] ?? ""))) ||
      (ch === "#" && options.hashComments)
    ) {
      let j = i;
      while (j < n && sql[j] !== "\n") j++;
      push("comment", sql.slice(i, j), i, j);
      i = j;
    } else if (ch === "/" && sql[i + 1] === "*") {
      let j = i + 2;
      let depth = 1;
      while (j < n && depth) {
        if (sql.startsWith("*/", j)) {
          depth--;
          j += 2;
        } else if (options.nestedComments && sql.startsWith("/*", j)) {
          depth++;
          j += 2;
        } else j++;
      }
      const end = j;
      push("comment", sql.slice(i, end), i, end, depth === 0);
      i = end;
    } else if (
      ch === "$" &&
      options.dollarQuotedStrings &&
      /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.test(sql.slice(i))
    ) {
      const delimiter = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i))![0];
      const close = sql.indexOf(delimiter, i + delimiter.length);
      const end = close < 0 ? n : close + delimiter.length;
      push("string", sql.slice(i, end), i, end, close >= 0, delimiter);
      i = end;
    } else if (ch === "'" || (ch === '"' && options.doubleQuotedStrings)) {
      const prefix =
        options.escapedStringPrefixes &&
        /[eE]/.test(sql[i - 1] ?? "") &&
        (i < 2 || !WORD_PART.test(sql[i - 2]));
      const { end, closed } = scanQuoted(sql, i, ch, options.backslashEscapes || prefix);
      push("string", sql.slice(i, end), i, end, closed, ch);
      i = end;
    } else if (ch === '"' || ch === "`" || (ch === "[" && options.brackets)) {
      const { end, closed, text } = scanQuoted(sql, i, ch === "[" ? "]" : ch);
      push("quoted", text, i, end, closed, ch);
      i = end;
    } else if (WORD_START.test(ch)) {
      let j = i + 1;
      while (j < n && WORD_PART.test(sql[j])) j++;
      push("word", sql.slice(i, j), i, j);
      i = j;
    } else {
      const type: Token["type"] =
        ch === "."
          ? "dot"
          : ch === ","
            ? "comma"
            : ch === "("
              ? "open"
              : ch === ")"
                ? "close"
                : ch === ";"
                  ? "semi"
                  : "other";
      push(type, ch, i, i + 1);
      i++;
    }
  }
  return tokens;
}


export function insideLiteral(tokens: Token[], offset: number): boolean {
  return tokens.some((t) => {
    if (t.type !== "comment" && t.type !== "string") return false;
    if (offset <= t.start) return false;

    const toEnd =
      !t.closed || (t.type === "comment" && (t.text.startsWith("--") || t.text.startsWith("#")));
    return toEnd ? offset <= t.end : offset < t.end;
  });
}


export function statementTokens(tokens: Token[], offset: number): Token[] {
  let from = 0;
  let to = tokens.length;
  for (let k = 0; k < tokens.length; k++) {
    if (tokens[k].type !== "semi") continue;
    if (tokens[k].end <= offset) from = k + 1;
    else {
      to = k;
      break;
    }
  }
  return tokens.slice(from, to).filter((t) => t.type !== "comment");
}

const isIdent = (t: Token | undefined): t is Token =>
  !!t && (t.type === "word" || t.type === "quoted");


export function caretWord(stmt: Token[], offset: number) {
  const head = stmt.filter((t) => t.start < offset);
  let prefix = "";
  let inQuote = "";
  const last = head[head.length - 1];
  if (last && last.type === "word" && last.end >= offset) {
    prefix = last.text.slice(0, offset - last.start);
    head.pop();
  } else if (last && last.type === "quoted" && (!last.closed || offset < last.end)) {
    prefix = last.text.slice(0, Math.max(0, offset - last.start - 1));
    inQuote = last.quote;
    head.pop();
  }
  const qualifier: string[] = [];
  while (
    head.length >= 2 &&
    head[head.length - 1].type === "dot" &&
    isIdent(head[head.length - 2])
  ) {
    qualifier.unshift(head[head.length - 2].text);
    head.length -= 2;
  }
  return { head, prefix, inQuote, qualifier };
}


const NOT_ALIAS = new Set(
  (
    "where on join inner left right full cross outer natural group order limit union intersect except " +
    "having using lateral window set select from as qualify offset fetch for with partition " +
    "tablesample values"
  ).split(" "),
);


export function collectTables(stmt: Token[]): SqlTableRef[] {
  const refs: SqlTableRef[] = [];
  for (let i = 0; i < stmt.length; i++) {
    const t = stmt[i];
    if (t.type !== "word") continue;
    const keyword = t.text.toLowerCase();
    if (keyword !== "from" && keyword !== "join") continue;
    let j = i + 1;
    for (;;) {
      if (!isIdent(stmt[j])) break;
      const parts = [stmt[j].text];
      j++;
      while (stmt[j]?.type === "dot" && isIdent(stmt[j + 1])) {
        parts.push(stmt[j + 1].text);
        j += 2;
      }
      let alias = "";
      const next = stmt[j];
      if (next?.type === "word" && next.text.toLowerCase() === "as" && isIdent(stmt[j + 1])) {
        alias = stmt[j + 1].text;
        j += 2;
      } else if (
        isIdent(next) &&
        !(next.type === "word" && NOT_ALIAS.has(next.text.toLowerCase()))
      ) {
        alias = next.text;
        j++;
      }
      refs.push({
        database: parts.length >= 2 ? parts[parts.length - 2] : null,
        table: parts[parts.length - 1],
        alias,
      });
      if (keyword === "from" && stmt[j]?.type === "comma") {
        j++;
        continue;
      }
      break;
    }
  }
  return refs;
}


export function resolveQualifier(
  qualifier: string[],
  tables: SqlTableRef[],
): { database: string | null; table: string }[] | null {
  if (qualifier.length >= 2)
    return [{ database: qualifier[qualifier.length - 2], table: qualifier[qualifier.length - 1] }];
  const key = qualifier[0]?.toLowerCase();
  const hit =
    tables.find((t) => t.alias.toLowerCase() === key) ??
    tables.find((t) => t.table.toLowerCase() === key);
  return hit ? [{ database: hit.database, table: hit.table }] : null;
}

const TABLE_CLAUSES = new Set(["from", "join", "into", "update", "table"]);
const COLUMN_CLAUSES = new Set(
  "select where on having set by and or when then else case distinct using qualify exists not in between like".split(
    " ",
  ),
);


function clauseOf(head: Token[]): { kind: "table" | "column" | null; index: number } {
  let depth = 0;
  for (let k = head.length - 1; k >= 0; k--) {
    const t = head[k];
    if (t.type === "close") depth++;
    else if (t.type === "open") depth = Math.max(0, depth - 1);
    else if (depth === 0 && t.type === "word") {
      const w = t.text.toLowerCase();
      if (TABLE_CLAUSES.has(w)) return { kind: "table", index: k };
      if (COLUMN_CLAUSES.has(w)) return { kind: "column", index: k };
    }
  }
  return { kind: null, index: -1 };
}

const EMPTY: CompletionPlan = { suggest: [], prefix: "", inQuote: "" };

export function analyzeRules(
  sql: string,
  offset: number,
  options: AnalyzeOptions = {},
): CompletionPlan {
  const all = tokenize(sql, options);
  if (insideLiteral(all, offset)) return EMPTY;
  const stmt = statementTokens(all, offset);
  const { head, prefix, inQuote, qualifier } = caretWord(stmt, offset);
  const tables = collectTables(stmt);
  const clause = clauseOf(head);
  const rest = clause.index >= 0 ? head.slice(clause.index + 1) : head;
  const last = rest[rest.length - 1];

  let suggest: Suggestion[];
  if (clause.kind === "table" && (!last || last.type === "comma")) {
    suggest = qualifier.length
      ? [{ type: "table", database: qualifier[qualifier.length - 1] }]
      : [{ type: "database" }, { type: "table", database: null }];
  } else if (clause.kind === "column") {
    if (qualifier.length === 0) {
      suggest = [
        { type: "column", refs: tables.map((t) => ({ database: t.database, table: t.table })) },
        { type: "function" },
        { type: "keyword" },
      ];
    } else {
      const refs = resolveQualifier(qualifier, tables);
      suggest = refs
        ? [{ type: "column", refs }]
        : qualifier.length === 1
          ? [{ type: "table", database: qualifier[0] }]
          : [];
    }
  } else {
    suggest = qualifier.length ? [] : [{ type: "keyword" }];
  }
  return { suggest, prefix, inQuote };
}
