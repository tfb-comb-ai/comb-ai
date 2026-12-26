// @ts-nocheck
import { type AnyType } from './any';
import { OrganizationMemberRole } from './organizationMemberProfile';
import { ProjectMemberRole } from './projectMemberRole';
import { type ProjectType, type WarehouseTypes } from './projects';




export type Organization = {




    organizationUuid: string;



    name: string;




    chartColors?: string[];




    chartDarkColors?: string[];




    colorPaletteUuid?: string;




    needsProject?: boolean;



    defaultProjectUuid?: string;
    createdAt?: Date;








    pgWire?: {
        enabled: boolean;




        tlsRequired?: boolean;
        host: string | null;
        port: number | null;
    };
};

export type CreateOrganization = Pick<Organization, 'name'>;

export type UpdateOrganization = Partial<
    Omit<Organization, 'organizationUuid' | 'needsProject'>
>;

export type ApiOrganization = {
    status: 'ok';
    results: Organization;
};




export type OrganizationProject = {




    projectUuid: string;
    slug?: string;
    name: string;
    type: ProjectType;
    createdByUserUuid: string | null;
    createdByUserName: string | null;
    createdAt: Date;
    upstreamProjectUuid: string | null;
    warehouseType?: WarehouseTypes;
    expiresAt: Date | null;
    provisioningSource?: string | null;
};




export type ApiOrganizationProjects = {
    status: 'ok';
    results: OrganizationProject[];
};

export type OnbordingRecord = {
    ranQueryAt: Date | null;
    shownSuccessAt: Date | null;
    playgroundProjectDeletedAt?: Date | null;
};

export type OnboardingStatus = {
    ranQuery: boolean;
};

export type ApiOnboardingStatusResponse = {
    status: 'ok';
    results: OnboardingStatus;
};

export type AllowedEmailDomainsRole =
    | OrganizationMemberRole.EDITOR
    | OrganizationMemberRole.INTERACTIVE_VIEWER
    | OrganizationMemberRole.VIEWER
    | OrganizationMemberRole.MEMBER;

export const AllowedEmailDomainsRoles: Array<AllowedEmailDomainsRole> = [
    OrganizationMemberRole.EDITOR,
    OrganizationMemberRole.INTERACTIVE_VIEWER,
    OrganizationMemberRole.VIEWER,
    OrganizationMemberRole.MEMBER,
];

export function isAllowedEmailDomainsRole(
    role: OrganizationMemberRole,
): role is AllowedEmailDomainsRole {
    return AllowedEmailDomainsRoles.includes(role as AnyType);
}

export type AllowedEmailDomainProjectsRole =
    | ProjectMemberRole.EDITOR
    | ProjectMemberRole.INTERACTIVE_VIEWER
    | ProjectMemberRole.VIEWER;

export const AllowedEmailDomainProjectRoles: Array<AllowedEmailDomainProjectsRole> =
    [
        ProjectMemberRole.EDITOR,
        ProjectMemberRole.INTERACTIVE_VIEWER,
        ProjectMemberRole.VIEWER,
    ];

export function isAllowedEmailDomainProjectRole(
    role: ProjectMemberRole | OrganizationMemberRole,
): role is AllowedEmailDomainProjectsRole {
    return (AllowedEmailDomainProjectRoles as unknown[]).includes(role);
}

export type AllowedEmailDomains = {
    organizationUuid: string;
    emailDomains: string[];
    role: AllowedEmailDomainsRole;
    projects: Array<{
        projectUuid: string;
        role: AllowedEmailDomainProjectsRole;
    }>;
};

export type UpdateAllowedEmailDomains = Omit<
    AllowedEmailDomains,
    'organizationUuid'
>;

export type ApiOrganizationAllowedEmailDomains = {
    status: 'ok';
    results: AllowedEmailDomains;
};

export type OrganizationColorPalette = {
    colorPaletteUuid: string;
    organizationUuid: string;
    name: string;
    colors: string[];
    darkColors: string[] | null;
    createdAt: Date;
};

export type OrganizationColorPaletteWithIsActive = OrganizationColorPalette & {
    isActive: boolean;
};

export type CreateColorPalette = {
    name: string;
    colors: string[];
    darkColors?: string[];
};

export type UpdateColorPalette = {
    uuid: string;
    name?: string;
    colors?: string[];
    darkColors?: string[];
};

export type ApiColorPaletteResponse = {
    status: 'ok';
    results: OrganizationColorPalette;
};

export type ApiColorPalettesResponse = {
    status: 'ok';
    results: OrganizationColorPaletteWithIsActive[];
};

export type ApiCreatedColorPaletteResponse = {
    status: 'ok';
    results: OrganizationColorPalette;
};







export type ColorPaletteSource =
    | { type: 'config' }
    | { type: 'default' }
    | { type: 'organization'; uuid: string; name: string }
    | { type: 'project'; uuid: string; name: string }
    | { type: 'space'; uuid: string; name: string }
    | { type: 'dashboard'; uuid: string; name: string }
    | { type: 'chart'; uuid: string; name: string };

export type ResolvedProjectColorPalette = {
    colors: string[];
    darkColors: string[] | null;
    paletteUuid: string | null;
    paletteName: string | null;
    source: ColorPaletteSource;
};

export type ApiProjectColorPaletteResponse = {
    status: 'ok';
    results: ResolvedProjectColorPalette;
};
