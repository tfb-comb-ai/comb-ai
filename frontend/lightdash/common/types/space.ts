// @ts-nocheck
import { type ServiceAccount } from '../ee/serviceAccounts/types';
// eslint-disable-next-line import/no-cycle
import { type SpaceDashboard } from './dashboard';
import { type KnexPaginatedData } from './knex-paginate';
import { type OrganizationMemberRole } from './organizationMemberProfile';
import { type ProjectMemberRole } from './projectMemberRole';
// eslint-disable-next-line import/no-cycle
import { type SpaceQuery } from './savedCharts';
import { type UserAvatarColorValue } from './userAvatars';


export enum DirectSpaceAccessOrigin {
    USER_ACCESS = 'user_access',
    GROUP_ACCESS = 'group_access',
}
export type DirectSpaceAccess = {
    userUuid: string;
    spaceUuid: string;
    groupUuid: string | null;
    role: SpaceMemberRole;
    from: DirectSpaceAccessOrigin;
};

export type OrganizationSpaceAccess = {
    userUuid: string;
    spaceUuid: string;
    role: OrganizationMemberRole;
};

export enum ProjectSpaceAccessOrigin {
    PROJECT_MEMBERSHIP = 'project_membership',
    GROUP_MEMBERSHIP = 'group_membership',
}

export type ProjectSpaceAccess = {
    userUuid: string;
    spaceUuid: string;
    role: ProjectMemberRole;
    from: ProjectSpaceAccessOrigin;
};

export type ChainSpaceDirectAccess = {
    spaceUuid: string;
    directAccess: DirectSpaceAccess[];
};

export type SpaceAccessWithInheritanceInput = {
    spaceUuid: string;
    inheritsFromOrgOrProject: boolean;
    chainDirectAccess: ChainSpaceDirectAccess[];
    projectAccess: ProjectSpaceAccess[];
    organizationAccess: OrganizationSpaceAccess[];
};

export type Space = {
    organizationUuid: string;
    uuid: string;
    name: string;
    inheritsFromOrgOrProject: boolean;
    queries: SpaceQuery[];
    projectUuid: string;
    dashboards: SpaceDashboard[];





    access: SpaceShare[];
    groupsAccess: SpaceGroup[];
    pinnedListUuid: string | null;
    pinnedListOrder: number | null;
    slug: string;
    childSpaces: SpaceSummaryBase[];
    parentSpaceUuid: string | null;
    inheritParentPermissions: boolean;
    projectMemberAccessRole: SpaceMemberRole | null;
    colorPaletteUuid: string | null;

    path: string;
    breadcrumbs?: {
        name: string;
        uuid: string;
        hasAccess: boolean;
    }[];
};



export type SpaceSummaryBase = Pick<
    Space,
    | 'organizationUuid'
    | 'projectUuid'
    | 'uuid'
    | 'name'
    | 'inheritParentPermissions'
    | 'projectMemberAccessRole'
    | 'pinnedListUuid'
    | 'pinnedListOrder'
    | 'slug'
    | 'parentSpaceUuid'
    | 'path'
> & {
    chartCount: number;
    dashboardCount: number;
    childSpaceCount: number;
    appCount: number;
    documentCount: number;
    deletedAt?: Date;
    deletedBy?: {
        userUuid: string;
        firstName: string;
        lastName: string;
    };
};

export type SpaceSummary = SpaceSummaryBase & {
    inheritsFromOrgOrProject: boolean;
    userAccess: SpaceAccess | undefined;
    access: string[];
};

export type CreateSpace = {
    name: string;
    inheritParentPermissions?: boolean;
    access?: Pick<SpaceShare, 'userUuid' | 'role'>[];
    parentSpaceUuid?: string;
};

export type UpdateSpace = {
    name: string;
    inheritParentPermissions?: boolean;

    projectMemberAccessRole?: SpaceMemberRole | null;
    colorPaletteUuid?: string | null;
};

export type SpaceAccessUserMetadata = {
    firstName: string;
    lastName: string;
    email: string;
    isInternal: boolean;
    avatarUrl: string | null;
    avatarGradient: UserAvatarColorValue | null;
};

export type SpaceInheritanceChainItem = {
    spaceUuid: string;
    spaceName: string;
    inheritParentPermissions: boolean;
};

export type SpaceInheritanceChain = {

    chain: SpaceInheritanceChainItem[];

    inheritsFromOrgOrProject: boolean;
};



export type GrantSource =
    | 'app'
    | 'dashboard'
    | 'saved_chart'
    | 'sql_chart'
    | 'document';


export type SpaceAccess = {
    userUuid: string;
    role: SpaceMemberRole;
    hasDirectAccess: boolean;
    projectRole: ProjectMemberRole | undefined;
    inheritedRole: OrganizationMemberRole | ProjectMemberRole | undefined;
    inheritedFrom:
        | 'organization'
        | 'project'
        | 'group'
        | 'space_group'
        | 'parent_space'
        | undefined;


    grantedVia?: GrantSource;
    grantSourceUuid?: string;
};


export type SpaceShare = SpaceAccess & SpaceAccessUserMetadata;

export type SpaceGroup = {
    groupUuid: string;
    groupName: string;
    spaceRole: SpaceMemberRole;
};

export enum SpaceMemberRole {
    VIEWER = 'viewer',
    EDITOR = 'editor',
    ADMIN = 'admin',
}

export type ApiSpaceSummaryListResponse = {
    status: 'ok';
    results: SpaceSummary[];
};

export type ApiSpaceResponse = {
    status: 'ok';
    results: Space;
};



export type PersonalSpaceSummary = Pick<Space, 'uuid' | 'name' | 'slug'>;

export type ApiPersonalSpaceResponse = {
    status: 'ok';
    results: PersonalSpaceSummary | null;
};

export type SpaceAccessListFilters = {
    searchQuery?: string;
    userUuids?: string[];

    directOnly?: boolean;
};

export type ApiSpaceServiceAccountCandidatesResponse = {
    status: 'ok';
    results: Pick<ServiceAccount, 'userUuid' | 'description'>[];
};

export type ApiSpaceAccessListResponse = {
    status: 'ok';
    results: KnexPaginatedData<SpaceShare[]>;
};

export type SpaceDeleteImpact = {
    spaces: {
        uuid: string;
        name: string;
        parentSpaceUuid: string | null;
        chartCount: number;
        dashboardCount: number;
        appCount: number;
        documentCount: number;
    }[];
    charts: { uuid: string; name: string; spaceUuid: string }[];
    dashboards: { uuid: string; name: string; spaceUuid: string }[];
    documents: { uuid: string; name: string; spaceUuid: string }[];
    apps: { uuid: string; spaceUuid: string | null }[];
    chartCount: number;
    dashboardCount: number;
    appCount: number;
    documentCount: number;
};

export type ApiSpaceDeleteImpactResponse = {
    status: 'ok';
    results: SpaceDeleteImpact;
};

export type AddSpaceUserAccess = {
    userUuid: string;
    spaceRole: SpaceMemberRole;
};

export type AddSpaceGroupAccess = {
    groupUuid: string;
    spaceRole: SpaceMemberRole;
};
