/* SHUZI-PATCH



 */
import { toast } from "sonner";
import { translate } from "@/i18n/runtime";
import { saveToDownloadCenter } from "@/lib/download-center";
import { ExportBlockedError, reportExportAllowed } from "../export-gate";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "application/json": "json",
  "text/csv": "csv",
  "application/zip": "zip",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};


export function exportFileName(name: string, type: string): string {
  const ext = EXTENSIONS[type.split(";")[0].trim()];
  return !ext || name.toLowerCase().endsWith(`.${ext}`) ? name : `${name}.${ext}`;
}





export async function saveExport(source: string | Blob, name: string): Promise<void> {

  if (!reportExportAllowed()) {
    const message = translate("common:settings.switches.exportBlocked");
    toast.error(message);
    throw new ExportBlockedError(message);
  }
  const blob = typeof source === "string" ? await (await fetch(source)).blob() : source;
  await saveToDownloadCenter(blob, exportFileName(name, blob.type), blob.type || undefined);
}
