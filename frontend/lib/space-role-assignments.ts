import type { SpaceGroup, SpaceMemberOut } from "./contracts.gen";

export interface RoleMemberAssignment {
  user_id: string;
  display_name: string;
  direct: boolean;
  groups: { id: string; name: string }[];
}


export function roleMemberAssignments(
  roleId: string,
  members: readonly SpaceMemberOut[],
  groups: readonly SpaceGroup[],
): RoleMemberAssignment[] {
  const roleGroups = groups.filter((group) => group.role_ids.includes(roleId));
  return members
    .filter((member) => !member.is_owner)
    .map((member) => ({
      user_id: member.user_id,
      display_name: member.display_name,
      direct: member.role_ids?.includes(roleId) ?? false,
      groups: roleGroups
        .filter((group) => group.member_ids.includes(member.user_id))
        .map((group) => ({ id: group.id, name: group.name })),
    }))
    .filter((member) => member.direct || member.groups.length > 0)
    .sort(
      (left, right) =>
        left.display_name.localeCompare(right.display_name) ||
        left.user_id.localeCompare(right.user_id),
    );
}


export function canReadSpaceRoster(permissions: readonly string[]): boolean {
  return permissions.some((permission) =>
    ["members.manage", "groups.manage", "roles.manage", "access.manage", "space.manage"].includes(
      permission,
    ),
  );
}


export function canModifyRole(permissions: readonly string[], actions: readonly string[]): boolean {
  return (
    permissions.includes("roles.manage") && actions.every((action) => permissions.includes(action))
  );
}
