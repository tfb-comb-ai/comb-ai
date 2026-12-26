



import type { MemoryBinding, MemoryOut, MemorySource } from "@/lib/assistant.gen";
import { t } from "@/lib/assistant/text";

export const MEMORY_LIMITS = { title: 60, description: 300, body: 8000, general: 4000 } as const;

export type BindingState = "ok" | "missing" | "unknown";


export function bindingState(
  binding: Pick<MemoryBinding, "kind" | "code">,
  resources: { kind: string; code: string }[] | undefined,
): BindingState {
  if (!resources) return "unknown";
  return resources.some((r) => r.kind === binding.kind && r.code === binding.code)
    ? "ok"
    : "missing";
}





export function serverBindingState(
  binding: Pick<MemoryBinding, "space_id" | "kind" | "code">,
  stale: MemoryOut["stale_bindings"],
): "retired" | "missing" | undefined {
  return stale?.find(
    (s) => s.space_id === binding.space_id && s.kind === binding.kind && s.code === binding.code,
  )?.status;
}

export function sourceLabel(source: MemorySource): string {
  switch (source.via) {
    case "settings":
      return t.memorySourceSettings();
    case "chat":
      return t.memorySourceChat();
    case "admin":
      return t.memorySourceAdmin(source.actor_id);
    case "rollback":
      return t.memorySourceRollback(source.from_version ?? "?");
    case "migration":
      return t.memorySourceMigration();
  }
}

export function validateWork(draft: {
  title: string;
  description: string;
  body: string;
}): string[] {
  const problems: string[] = [];
  if (!draft.title.trim()) problems.push(t.memoryTitleRequired());
  if (draft.title.length > MEMORY_LIMITS.title)
    problems.push(t.memoryTitleTooLong(MEMORY_LIMITS.title));
  if (draft.description.length > MEMORY_LIMITS.description) {
    problems.push(t.memoryDescriptionTooLong(MEMORY_LIMITS.description));
  }
  if (!draft.body.trim()) problems.push(t.memoryBodyRequired());
  if (draft.body.length > MEMORY_LIMITS.body)
    problems.push(t.memoryBodyTooLong(MEMORY_LIMITS.body));
  return problems;
}


export function accessActionLabel(action: "view" | "export" | "memory_view"): string {
  if (action === "export") return t.actionExported();
  if (action === "memory_view") return t.actionViewedMemory();
  return t.actionOpened();
}


export const STALE_DAYS = 90;
export function staleSince(
  memory: { last_used_at?: string | null; updated_at: string },
  now: Date = new Date(),
): boolean {
  const since = new Date(memory.last_used_at ?? memory.updated_at).getTime();
  return now.getTime() - since > STALE_DAYS * 24 * 3600 * 1000;
}
