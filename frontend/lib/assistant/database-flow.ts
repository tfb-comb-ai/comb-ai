import { ApiError } from "@/lib/api";
import type { DatabaseTable } from "@/lib/assistant.gen";


export const needsOverwrite = (error: unknown): boolean =>
  error instanceof ApiError && error.code === "TARGET_NOT_EMPTY";


export const canMigrate = (state: {
  url: string;
  secretConfigured: boolean;
  busy: boolean;
}): boolean => state.url.trim() !== "" && state.secretConfigured && !state.busy;

export const conversationsIn = (tables: DatabaseTable[]): number =>
  tables.find((table) => table.name === "session")?.rows ?? 0;
