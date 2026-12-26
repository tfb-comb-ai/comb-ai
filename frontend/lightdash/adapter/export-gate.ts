







let allowed: boolean | null = null;
const listeners = new Set<() => void>();


export function setReportExport(value: boolean | null): void {
  if (value === allowed) return;
  allowed = value;
  for (const listener of listeners) listener();
}

export function reportExportAllowed(): boolean {
  return allowed !== false;
}

export function onReportExportChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export class ExportBlockedError extends Error {}




let editable: boolean | null = null;


export function setReportEdit(value: boolean | null): void {
  if (value === editable) return;
  editable = value;
  for (const listener of listeners) listener();
}

export function reportEditAllowed(): boolean {
  return editable !== false;
}
