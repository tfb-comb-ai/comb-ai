import { translate } from "@/i18n/runtime";
import type { NativeQueryRequest, NativeQueryResult, QueryResult } from "./contracts.gen";
import { toQueryResult } from "./native-query";
import { appendPage } from "./workbench";
import { saveToDownloadCenter } from "./download-center";
export type ExplorerTool = "graphic" | "perspective";

export type ReportKind = ExplorerTool | "chart" | "dashboard" | "dataapp";
export interface ExplorerIdentity {
  tool: ExplorerTool;
  model: string;
  artifact: string;
  view: string;
  fields?: string[];
}
export interface ExplorerConfig extends ExplorerIdentity {
  format: 1;
  config: unknown;
}
export async function fetchCompleteResult(
  query: NativeQueryRequest,
  run: (q: NativeQueryRequest) => Promise<NativeQueryResult>,
  signal: AbortSignal,
  maxRows = Infinity,
): Promise<QueryResult> {
  let result: QueryResult | undefined;
  const cursors = new Set<string>();
  while (true) {
    signal.throwIfAborted();
    const page = {
      ...query,
      release_id: result?.semantic_revision ?? query.release_id,
      snapshot_set_id: result?.version ?? query.snapshot_set_id,
      cursor: result?.next_cursor,
      query: { ...query.query, limit: Math.min(10000, maxRows) },
    };
    const response = await run(page);
    const next = toQueryResult(response, page);
    signal.throwIfAborted();
    if (
      (query.snapshot_set_id && next.version !== query.snapshot_set_id) ||
      (query.release_id && next.semantic_revision !== query.release_id)
    )
      throw new Error(translate("host:m_898e7de302f9"));
    result = result ? appendPage(result, next) : next;
    if (result.rows.length > maxRows || (result.rows.length >= maxRows && result.next_cursor))
      throw new Error(translate("host:m_1ef94e1d5641", { v0: maxRows }));
    if (!result.next_cursor) return result;
    if (cursors.has(result.next_cursor)) throw new Error(translate("host:m_15989fe5b125"));
    cursors.add(result.next_cursor);
  }
}
export function toExplorerData(result: QueryResult) {
  const types: Record<string, "string" | "integer" | "boolean"> = {};
  const exactFields: string[] = [];
  for (const [i, c] of result.columns.entries()) {
    const numeric = ["decimal", "integer", "float"].includes(c.type);
    const safe =
      numeric &&
      result.rows.every(
        (r) =>
          r[i] == null ||
          (/^-?\d+(?:\.0+)?$/.test(String(r[i])) && Number.isSafeInteger(Number(r[i]))),
      );
    types[c.name] = safe ? "integer" : c.type === "boolean" ? "boolean" : "string";
    if (numeric && !safe) exactFields.push(c.label || c.name);
  }
  const rows = result.rows.map((r) =>
    Object.fromEntries(
      result.columns.map((c, i) => [
        c.name,
        r[i] == null
          ? null
          : types[c.name] === "integer"
            ? Number(r[i])
            : types[c.name] === "boolean"
              ? r[i]
              : String(r[i]),
      ]),
    ),
  );
  return { rows, types, exactFields };
}
export function parseExplorerConfig(text: string, identity: ExplorerIdentity): ExplorerConfig {
  if (text.length > 2_000_000) throw new Error(translate("host:m_18bd0feafd36"));
  const parsed = JSON.parse(text) as ExplorerConfig;
  if (
    !parsed ||
    parsed.format !== 1 ||
    parsed.tool !== identity.tool ||
    parsed.model !== identity.model ||
    parsed.artifact !== identity.artifact ||
    parsed.view !== identity.view ||
    JSON.stringify(parsed.fields) !== JSON.stringify(identity.fields) ||
    parsed.config == null
  )
    throw new Error(translate("host:m_667bc0b107bb"));
  return parsed;
}

export function downloadText(name: string, value: string, type = "application/json") {
  return saveToDownloadCenter(value, name, type);
}
