// @ts-nocheck
import type { ApiSuccessEmpty } from './api/success';
import type { OrganizationMemberRole } from './organizationMemberProfile';
import type { ProjectMemberRole } from './projectMemberRole';
import type { PromotionAction } from './promotion';

export type RoleLevel = 'project' | 'organization';





export type OrganizationRoleSet = {
    systemRole: OrganizationMemberRole | null;
    customRoleUuids: string[];
};

export type ProjectRoleSet = {
    systemRole: ProjectMemberRole | null;
    customRoleUuids: string[];
};

export type ProjectAccess = {
    projectUuid: string;
    userUuid: string;
    roleUuid: string;
    roleName: string;
    firstName: string;
    lastName: string;
    hasMultipleRoles?: boolean;
};

export type GroupProjectAccess = {
    groupUuid: string;
    projectUuid: string;
    roleUuid: string;
    roleName: string;
    groupName: string;
    hasMultipleRoles?: boolean;
};

export type Role = {
    roleUuid: string;
    name: string;
    description: string | null;
    level: RoleLevel;
    organizationUuid: string | null;
    ownerType: 'user' | 'system';
    createdBy: string | null;
    createdAt: Date | null;
    updatedAt: Date | null;
};

export type RoleWithScopes = Role & {
    scopes: string[];
};

export type CreateRole = {
    name: string;
    description?: string;
    level?: RoleLevel;
    scopes?: string[];
};

export type UpdateRole = {
    name?: string;
    description?: string | null;
    scopes?: {
        add: string[];
        remove: string[];
    };
};

export type CustomRoleAsCode = {
    version: 1;
    name: string;
    description: string | null;
    level: RoleLevel;
    scopes: string[];
};

export type ApiCustomRoleAsCodeListResponse = {
    status: 'ok';
    results: {
        customRoles: CustomRoleAsCode[];
    };
};

export type ApiCustomRoleAsCodeUpsertResponse = {
    status: 'ok';
    results: {
        action:
            | PromotionAction.CREATE
            | PromotionAction.UPDATE
            | PromotionAction.NO_CHANGES;
    };
};

export type AddScopesToRole = {
    scopeNames: string[];
};


export type ApiGetRolesResponse = {
    status: 'ok';
    results: Role[] | RoleWithScopes[];
};

export type ApiRoleWithScopesResponse = {
    status: 'ok';
    results: RoleWithScopes;
};

export type ApiDefaultRoleResponse = {
    status: 'ok';
    results: Role;
};

export type ApiDeleteRoleResponse = ApiSuccessEmpty;

export type ApiRemoveScopeFromRoleResponse = ApiSuccessEmpty;

export type ApiUnassignRoleFromUserResponse = ApiSuccessEmpty;

export type ApiGetProjectAccessResponse = {
    status: 'ok';
    results: {
        users: ProjectAccess[];
        groups: GroupProjectAccess[];
    };
};


export type RoleAssignment = {
    roleId: string;
    roleName: string;
    ownerType: 'user' | 'system';
    assigneeType: 'user' | 'group';
    assigneeId: string;
    assigneeName: string;
    organizationId?: string;
    projectId?: string;
    createdAt: Date;
    updatedAt: Date;

    hasMultipleRoles?: boolean;
};

export type ApiOrganizationRoleSetResponse = {
    status: 'ok';
    results: OrganizationRoleSet;
};

export type ApiProjectRoleSetResponse = {
    status: 'ok';
    results: ProjectRoleSet;
};

export type CreateRoleAssignmentRequest = {
    roleId: string;
    assigneeType: 'user' | 'group';
    assigneeId: string;
};

export type CreateUserRoleAssignmentRequest = {
    roleId: string;
};

export type CreateGroupRoleAssignmentRequest = {
    roleId: string;
};

export type UpdateRoleAssignmentRequest = {
    roleId: string;
};

export type UpsertUserRoleAssignmentRequest = {
    roleId: string;
    sendEmail?: boolean;
};


export type ApiRoleAssignmentResponse = {
    status: 'ok';
    results: RoleAssignment;
};

export type ApiRoleAssignmentListResponse = {
    status: 'ok';
    results: RoleAssignment[];
};



export type RoleAssigneeKind =
    | 'organization_user'
    | 'project_user'
    | 'project_group'
    | 'service_account';

export type RoleAssignee = {
    kind: RoleAssigneeKind;
    assigneeId: string;
    assigneeName: string;
    projectUuid: string | null;
    projectName: string | null;
};

export type ApiRoleAssigneesResponse = {
    status: 'ok';
    results: RoleAssignee[];
};
