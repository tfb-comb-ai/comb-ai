import { ApiError } from "@/lib/api";





export const isModelGone = (error: unknown): boolean =>
  error instanceof ApiError && error.params.reason === "source_unavailable";





export const goneMessage = (error: unknown, general: string): string =>
  error instanceof ApiError &&
  Array.isArray(error.params.candidates) &&
  error.params.candidates.length > 0
    ? `${general}（${error.message}）`
    : general;
