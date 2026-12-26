type SpaceLabelSource = {
  name: string;
  kind: string;
  owner_id: string;
  owner_name?: string;

  via_admin?: boolean;
};

export type PersonalSpaceRelationship = "own" | "invited" | "admin";



export function personalSpaceRelationship(
  space: SpaceLabelSource,
  actorId?: string,
): PersonalSpaceRelationship | null {
  if (space.kind !== "personal" || !actorId) return null;
  if (space.owner_id === actorId) return "own";
  return space.via_admin ? "admin" : "invited";
}


export function personalSpaceRelationshipKey(relationship: PersonalSpaceRelationship) {
  return relationship === "own"
    ? "common:settings.ownPersonalSpace"
    : relationship === "admin"
      ? "common:settings.adminPersonalSpace"
      : "common:settings.invitedPersonalSpace";
}

export function spaceDisplayLabel(space: SpaceLabelSource, actorId?: string) {
  const relationship = personalSpaceRelationship(space, actorId);
  return {
    name: space.name,
    owner:
      relationship === "invited" || relationship === "admin"
        ? space.owner_name || space.owner_id
        : null,
  };
}
