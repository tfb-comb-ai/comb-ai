import type { SpaceDeletionPreview, SpaceSummary } from "./contracts.gen";


export function isSpaceDeletionPreview(value: unknown): value is SpaceDeletionPreview {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const preview = value as Record<string, unknown>;
  return (
    typeof preview.space_id === "string" &&
    preview.space_id.length > 0 &&
    typeof preview.name === "string" &&
    preview.name.length > 0 &&
    typeof preview.revision === "number" &&
    Number.isSafeInteger(preview.revision) &&
    preview.revision >= 1 &&
    typeof preview.archived === "boolean" &&
    typeof preview.can_delete === "boolean" &&
    Array.isArray(preview.blockers) &&
    preview.blockers.every((value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const blocker = value as Record<string, unknown>;
      return (
        typeof blocker.kind === "string" &&
        blocker.kind.length > 0 &&
        typeof blocker.count === "number" &&
        Number.isSafeInteger(blocker.count) &&
        blocker.count >= 1
      );
    })
  );
}

export function canDeleteTeamSpace(space: SpaceSummary, actorId: string | undefined): boolean {
  return (
    !!actorId &&
    space.kind === "team" &&
    space.archived &&
    space.owner_id === actorId &&
    space.permissions.includes("space.manage")
  );
}


export function canSubmitSpaceDeletion(
  space: SpaceSummary,
  actorId: string | undefined,
  preview: SpaceDeletionPreview | undefined,
  confirmation: string,
): boolean {
  return (
    canDeleteTeamSpace(space, actorId) &&
    isSpaceDeletionPreview(preview) &&
    preview.space_id === space.id &&
    preview.name === space.name &&
    preview.revision === space.revision &&
    preview.archived &&
    preview.can_delete &&
    preview.blockers.length === 0 &&
    confirmation === preview.name
  );
}
