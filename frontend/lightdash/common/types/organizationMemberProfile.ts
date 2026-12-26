// @ts-nocheck
import { type Group } from './groups';
import { type KnexPaginatedData } from './knex-paginate';
import { type UserAvatarColorValue } from './userAvatars';

export enum OrganizationMemberRole {
    MEMBER = 'member',
    VIEWER = 'viewer',
    INTERACTIVE_VIEWER = 'interactive_viewer',
    EDITOR = 'editor',
    DEVELOPER = 'developer',
    ADMIN = 'admin',
}

export const OrganizationMemberRoleLabels: Record<
    OrganizationMemberRole,
    string
> = {
    [OrganizationMemberRole.MEMBER]: 'Member',
    [OrganizationMemberRole.VIEWER]: 'Viewer',
    [OrganizationMemberRole.INTERACTIVE_VIEWER]: 'Interactive Viewer',
    [OrganizationMemberRole.EDITOR]: 'Editor',
    [OrganizationMemberRole.DEVELOPER]: 'Developer',
    [OrganizationMemberRole.ADMIN]: 'Admin',
};

export const isOrganizationMemberRole = (
    x: string,
): x is OrganizationMemberRole =>
    Object.values(OrganizationMemberRole).includes(x as OrganizationMemberRole);




export type OrganizationMemberProfile = {




    userUuid: string;
    userCreatedAt: Date;
    userUpdatedAt: Date;
    firstName: string;
    lastName: string;
    email: string;



    organizationUuid: string;



    role: OrganizationMemberRole;
    roleUuid: string | undefined;

    hasMultipleRoles?: boolean;



    isActive: boolean;



    isInviteExpired?: boolean;



    isPending?: boolean;



    avatarUrl: string | null;



    avatarGradient: UserAvatarColorValue | null;
};

export type OrganizationMemberProfileWithGroups = OrganizationMemberProfile & {
    groups: Pick<Group, 'name' | 'uuid'>[];
};

export const isOrganizationMemberProfileWithGroups = (
    obj: OrganizationMemberProfile | OrganizationMemberProfileWithGroups,
): obj is OrganizationMemberProfileWithGroups => 'groups' in obj;

export type OrganizationMemberProfileUpdate = {
    role: OrganizationMemberRole;
};

export type ApiOrganizationMemberProfiles = {
    status: 'ok';
    results: KnexPaginatedData<OrganizationMemberProfile[]>;
};

export type ApiOrganizationMemberProfile = {
    status: 'ok';
    results: OrganizationMemberProfile;
};
