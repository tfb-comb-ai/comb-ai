import { ApiError } from "@/lib/api";


export const isNothingToCompact = (error: unknown) =>
  error instanceof ApiError && error.code === "NOTHING_TO_COMPACT";
