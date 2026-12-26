import { ApiError } from "./api";









export type SaveConflictChoice = "overwrite" | "cancel";
export type SaveConflictInfo = { kind: string; code: string };
type Pending = SaveConflictInfo & { resolve: (choice: SaveConflictChoice) => void };

let current: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function subscribeSaveConflict(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const currentSaveConflict = (): SaveConflictInfo | null => current;


export function settleSaveConflict(choice: SaveConflictChoice): void {
  const pending = current;
  current = null;
  emit();
  pending?.resolve(choice);
}

export function askSaveConflict(info: SaveConflictInfo): Promise<SaveConflictChoice> {
  if (listeners.size === 0) return Promise.resolve("cancel");
  const stale = current;
  return new Promise<SaveConflictChoice>((resolve) => {
    current = { ...info, resolve };
    stale?.resolve("cancel");
    emit();
  });
}


export const isEditConflict = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 409 && error.code === "EDIT_CONFLICT";
