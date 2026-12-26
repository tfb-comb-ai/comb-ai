




import { api } from "@/lib/api";
import type { ArtifactDetail } from "@/lib/assistant.gen";
import { assertExportable } from "@/lib/assistant/export";
import { nativeToQueryResult } from "@/lib/assistant/native-table";
import type { NativeQueryResult } from "@/lib/contracts.gen";

import { createOffice } from "../api";
import { rangeA1 } from "./refresh";
import { valuesFromRows } from "./sources";

const MAX_ROWS = 5000;

export async function queryToOffice(
  sessionId: string,
  request: Record<string, unknown> & { model_id?: string },
  labels: { title: string; sheet: string; note: string },
  queryId: string,
): Promise<ArtifactDetail> {
  if (request.model_id) await assertExportable([request.model_id]);
  const result = await api.post<NativeQueryResult>("/query", request);
  const table = nativeToQueryResult(result, request);
  const names = table.columns.map((c) => c.name);
  const rows = (Array.isArray(result.data) ? result.data : []).slice(0, MAX_ROWS) as Record<
    string,
    unknown
  >[];
  const values = [table.columns.map((c) => c.label ?? c.name), ...valuesFromRows(rows, names)];
  const [{ xlsxOf }, { writeSources }, JSZip] = await Promise.all([
    import("../blank"),
    import("./sources"),
    import("jszip").then((m) => m.default),
  ]);
  const sheet = labels.sheet.replace(/[[\]:*?/\\]/g, "").slice(0, 31) || "Sheet1";
  const range = rangeA1({
    startRow: 0,
    startColumn: 0,
    endRow: values.length - 1,
    endColumn: Math.max(names.length, 1) - 1,
  });
  const name = `${labels.title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 100) || "data"}.xlsx`;

  const zip = await JSZip.loadAsync(await xlsxOf(sheet, values));
  await writeSources(zip, [
    {
      sheet,
      range,
      query_id: queryId,
      columns: names,
      header: true,
      request,
      at: new Date().toISOString(),
    },
  ]);
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });

  return createOffice(bytes, {
    format: "xlsx",
    name,
    title: labels.title.slice(0, 200),
    lossy: [],
    saved_as: "new",
    note: labels.note,
    session_id: sessionId,
  } as never);
}
