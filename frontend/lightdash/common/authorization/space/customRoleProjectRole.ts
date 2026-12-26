// @ts-nocheck
import { OrganizationMemberRole } from '../../types/organizationMemberProfile';
import {
    ProjectMemberRole,
    ProjectRoleOrder,
} from '../../types/projectMemberRole';
import { convertOrganizationRoleToProjectRole } from '../../utils/projectMemberRole';











export const getProjectRoleForSpaceAccess = (
    scopes: string[],
): ProjectMemberRole => {
    if (scopes.includes('manage:Space')) {
        return ProjectMemberRole.ADMIN;
    }
    if (scopes.includes('manage:Space@public')) {
        return ProjectMemberRole.EDITOR;
    }
    return ProjectMemberRole.VIEWER;
};







export const getOrganizationRoleForSpaceAccess = (
    scopes: string[],
): OrganizationMemberRole => {
    switch (getProjectRoleForSpaceAccess(scopes)) {
        case ProjectMemberRole.ADMIN:
            return OrganizationMemberRole.ADMIN;
        case ProjectMemberRole.EDITOR:
            return OrganizationMemberRole.EDITOR;
        default:
            return OrganizationMemberRole.VIEWER;
    }
};






export const getProjectRoleForRoleSetSpaceAccess = ({
    systemRole,
    customRoleScopes,
}: {
    systemRole: ProjectMemberRole | null;
    customRoleScopes: string[];
}): ProjectMemberRole => {
    const derived =
        customRoleScopes.length > 0
            ? getProjectRoleForSpaceAccess(customRoleScopes)
            : null;
    if (systemRole === null) {
        return derived ?? ProjectMemberRole.VIEWER;
    }
    if (derived === null) {
        return systemRole;
    }
    return ProjectRoleOrder[derived] > ProjectRoleOrder[systemRole]
        ? derived
        : systemRole;
};

export const getOrganizationRoleForRoleSetSpaceAccess = ({
    systemRole,
    customRoleScopes,
}: {
    systemRole: OrganizationMemberRole | null;
    customRoleScopes: string[];
}): OrganizationMemberRole => {
    const derived =
        customRoleScopes.length > 0
            ? getOrganizationRoleForSpaceAccess(customRoleScopes)
            : null;
    if (systemRole === null) {
        return derived ?? OrganizationMemberRole.VIEWER;
    }
    if (derived === null) {
        return systemRole;
    }

    const systemProjectRole = convertOrganizationRoleToProjectRole(systemRole);
    const derivedProjectRole = convertOrganizationRoleToProjectRole(derived);
    if (systemProjectRole === undefined) {
        return derived;
    }
    if (derivedProjectRole === undefined) {
        return systemRole;
    }
    return ProjectRoleOrder[derivedProjectRole] >
        ProjectRoleOrder[systemProjectRole]
        ? derived
        : systemRole;
};
