


export type LightdashApiError = {
  status: "error";
  error: { name: string; statusCode: number; message: string; data: Record<string, unknown> };
};

export const lightdashError = (
  name: string,
  statusCode: number,
  message: string,
  data: Record<string, unknown> = {},
): LightdashApiError => ({ status: "error", error: { name, statusCode, message, data } });

export function toLightdashError(e: unknown): LightdashApiError {
  if (typeof e === "object" && e !== null && (e as { status?: unknown }).status === "error")
    return e as LightdashApiError;
  const err = e instanceof Error ? e : new Error(String(e));
  const status = (err as { status?: unknown }).status;
  const kind = (err as { kind?: unknown }).kind;
  return lightdashError(
    err.name || "Error",
    typeof status === "number" ? status : 500,
    err.message,
    kind === undefined ? {} : { kind },
  );
}
