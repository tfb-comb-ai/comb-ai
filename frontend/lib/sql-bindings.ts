
















import type { ExternalSource, SqlInput } from "./contracts.gen";
import { tokenize, type Token } from "./sql/context";
import { dialectForKind, lexicalOptions, type ConnectionKind } from "./sql/source";






export const LEGACY_SCHEMA = "valuation";

export interface SqlCatalogEntry {

  name: string;

  origin: string;

  qualifier?: string;
  binding: { kind: "entry"; table_id: string } | { kind: "asset"; table_asset_id: string };
}

export interface SqlBindings {
  inputs: SqlInput[];

  ambiguous: { name: string; origins: string[] }[];
}

const isIdent = (token: Token | undefined): token is Token =>
  !!token && (token.type === "word" || token.type === "quoted") && token.closed;








function definedNames(tokens: Token[]): { name: string; from: number; to: number }[] {
  const scopes: { name: string; from: number; to: number }[] = [];
  const ends = new Map<number, number>();
  const containingEnd: number[] = [];
  const stack = [tokens.length];
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i].type === "close") stack.push(i);
    if (tokens[i].type === "open") ends.set(i, stack.length > 1 ? stack.pop()! : tokens.length);
    containingEnd[i] = stack.at(-1)!;
  }
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "word" || tokens[i].text.toLowerCase() !== "with") continue;
    let j = i + 1;
    const recursive = tokens[j]?.text.toLowerCase() === "recursive";
    if (recursive) j++;
    while (isIdent(tokens[j])) {
      const name = tokens[j++].text.toLowerCase();
      if (tokens[j]?.type === "open") j = (ends.get(j) ?? tokens.length) + 1;
      if (tokens[j]?.text.toLowerCase() !== "as") break;
      j++;
      if (tokens[j]?.text.toLowerCase() === "not") j++;
      if (tokens[j]?.text.toLowerCase() === "materialized") j++;
      if (tokens[j]?.type !== "open") break;
      const end = ends.get(j) ?? tokens.length;
      scopes.push({ name, from: recursive ? i : end + 1, to: containingEnd[i] });
      j = end + 1;
      if (tokens[j]?.type !== "comma") break;
      j++;
    }
  }
  return scopes;
}


function physicalRefs(tokens: Token[]): Token[][] {
  const defined = definedNames(tokens);
  const refs: Token[][] = [];
  const selects = new Set<number>();
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === "open") {
      depth++;
      continue;
    }
    if (token.type === "close") {
      selects.delete(depth--);
      continue;
    }
    if (token.type !== "word") continue;
    const word = token.text.toLowerCase();
    if (word === "select") selects.add(depth);
    if (!selects.has(depth) || (word !== "from" && word !== "join")) continue;
    if (
      word === "from" &&
      tokens[i - 1]?.type === "other" &&
      "#+-/%=<>!|&".includes(tokens[i - 1].text)
    )
      continue;
    let j = i + 1;
    for (;;) {
      if (!isIdent(tokens[j])) break;
      const parts = [tokens[j++]];
      while (tokens[j]?.type === "dot" && isIdent(tokens[j + 1])) {
        parts.push(tokens[j + 1]);
        j += 2;
      }
      if (tokens[j]?.type === "open") break;
      if (
        parts.length > 1 ||
        !defined.some(
          (scope) => scope.name === parts[0].text.toLowerCase() && i >= scope.from && i < scope.to,
        )
      )
        refs.push(parts);
      if (tokens[j]?.type === "word" && tokens[j].text.toLowerCase() === "as") j += 2;
      else if (isIdent(tokens[j])) j++;
      if (word !== "from" || tokens[j]?.type !== "comma") break;
      j++;
    }
  }
  return refs;
}

function bindRefs(refs: Token[][], catalog: SqlCatalogEntry[]): SqlBindings {
  const byName = new Map<string, SqlCatalogEntry[]>();
  for (const item of catalog) {
    const key = item.name.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), item]);
  }

  const inputs: SqlInput[] = [];
  const ambiguous: SqlBindings["ambiguous"] = [];


  for (const [key, matches] of byName) {
    const mentioned = refs.filter((parts) => parts.at(-1)!.text.toLowerCase() === key);
    if (!mentioned.length) continue;

    const named = matches.filter(
      (item) =>
        item.qualifier &&
        mentioned.some(
          (parts) => parts.at(-2)?.text.toLowerCase() === item.qualifier!.toLowerCase(),
        ),
    );
    const bare = mentioned.some((parts) => parts.length === 1);
    const candidates = named.length ? named : matches.filter((item) => !item.qualifier || bare);
    if (!candidates.length) continue;
    if (candidates.length > 1) {
      ambiguous.push({ name: matches[0].name, origins: candidates.map((item) => item.origin) });
      continue;
    }
    const { name, binding } = candidates[0];
    inputs.push(
      binding.kind === "entry"
        ? { alias: name, table_id: binding.table_id }
        : { alias: name, table_asset_id: binding.table_asset_id },
    );
  }
  return { inputs, ambiguous };
}


export function resolveSqlBindings(sql: string, catalog: SqlCatalogEntry[]): SqlBindings {
  const tokens = tokenize(sql, lexicalOptions("duckdb"));
  if (!tokens.every((token) => token.closed)) return { inputs: [], ambiguous: [] };
  return bindRefs(physicalRefs(tokens.filter((token) => token.type !== "comment")), catalog);
}

export function sqlWithTable(sql: string, name: string): string {
  return sql.trim() ? `${sql.replace(/\s+$/, "")} ${name}` : `SELECT * FROM ${name}`;
}






export function directConnection(
  bindings: { inputs: SqlInput[]; externals: ExternalSource[] },
  sql: string,
  kind: ConnectionKind = "duckdb",
): string | null {
  if (bindings.inputs.length || !bindings.externals.length) return null;
  const ids = new Set(bindings.externals.map((item) => item.connection_id));
  if (ids.size !== 1) return null;

  const tokensOf = (text: string) =>
    tokenize(text, lexicalOptions(dialectForKind(kind))).filter(
      (token) => token.type !== "comment",
    );
  const keyOf = (parts: Token[]) =>
    JSON.stringify(
      parts.map((token) => {
        if (["duckdb", "hive", "spark", "impala", "sqlserver"].includes(kind))
          return token.text.toLowerCase();
        if (kind === "postgresql" || kind === "kingbase")
          return token.quote ? token.text : token.text.toLowerCase();
        if (kind === "oracle") return token.quote ? token.text : token.text.toUpperCase();
        return token.text;
      }),
    );
  const main = tokensOf(sql);
  if (main.some((token) => !token.closed)) return null;
  const actual = new Set(physicalRefs(main).map(keyOf));
  const expected = new Set<string>();
  for (const item of bindings.externals) {
    const tokens = tokensOf(item.sql);
    if (tokens.at(-1)?.type === "semi") tokens.pop();
    if (
      tokens[0]?.text.toLowerCase() !== "select" ||
      tokens[1]?.text !== "*" ||
      tokens[2]?.text.toLowerCase() !== "from"
    )
      return null;
    const parts: Token[] = [];
    for (let i = 3; i < tokens.length; i++) {
      if ((i - 3) % 2 === 0) {
        if (!isIdent(tokens[i])) return null;
        parts.push(tokens[i]);
      } else if (tokens[i].type !== "dot") return null;
    }
    if (
      !parts.length ||
      tokens.at(-1)?.type === "dot" ||
      parts.at(-1)!.text.toLowerCase() !== item.alias.toLowerCase()
    )
      return null;
    expected.add(keyOf(parts));
  }
  return actual.size === expected.size && [...expected].every((key) => actual.has(key))
    ? bindings.externals[0].connection_id
    : null;
}
