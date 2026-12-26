




type Datum = { meta?: { value?: { formatted?: string } } } | undefined;

export function pieTooltipValue(datum: Datum, fallback: () => string): string {
  return datum?.meta?.value?.formatted ?? fallback();
}




export function pieValueForFormat(
  rows: { [fieldId: string]: { value: { raw?: unknown } } | undefined }[],
  metricId: string,
  summed: number,
): string | number {
  const raw = rows.length === 1 ? rows[0]?.[metricId]?.value.raw : undefined;
  return typeof raw === "string" || typeof raw === "number" ? raw : summed;
}
