// @ts-nocheck
import { type ApiSuccess } from '../../types/api/success';
import { type ContentAsCodeUpsertAction } from '../../types/contentAsCode/base';







export const ORGANIZATION_DESIGN_FILE_KINDS = [
    'css',
    'font',
    'image',
    'instruction',
] as const;

export type OrganizationDesignFileKind =
    (typeof ORGANIZATION_DESIGN_FILE_KINDS)[number];

export type ApiOrganizationDesignFile = {
    fileUuid: string;
    kind: OrganizationDesignFileKind;
    filename: string;
    contentType: string;
    sizeBytes: number;
    createdAt: Date;
};

export type ApiOrganizationDesign = {
    designUuid: string;
    organizationUuid: string;
    slug: string;
    name: string;
    description: string | null;





    extraInstructions: string | null;
    isDefault: boolean;
    createdAt: Date;
    updatedAt: Date;
    createdByUserUuid: string | null;
    files: ApiOrganizationDesignFile[];
};

export type CreateOrganizationDesignRequest = {
    name: string;
    description?: string;
};

export type UpdateOrganizationDesignRequest = {
    name?: string;
    description?: string | null;
    extraInstructions?: string | null;
};

export type ApiOrganizationDesignResponse = ApiSuccess<ApiOrganizationDesign>;

export interface OrganizationDesignPackageImportResult extends ApiOrganizationDesign {
    action: ContentAsCodeUpsertAction;
}

export type ApiOrganizationDesignPackageImportResponse =
    ApiSuccess<OrganizationDesignPackageImportResult>;

export type ApiOrganizationDesignsResponse = ApiSuccess<
    ApiOrganizationDesign[]
>;

export type ApiOrganizationDesignFileResponse =
    ApiSuccess<ApiOrganizationDesignFile>;

export const ORGANIZATION_DESIGN_PACKAGE_CODE_VERSION = 1 as const;
export const ORGANIZATION_DESIGN_PACKAGE_MANIFEST =
    'lightdash-theme.yml' as const;
export const ORGANIZATION_DESIGN_PACKAGE_CONTENT_TYPE =
    'application/x-tar' as const;

export type OrganizationDesignPackageManifest = {
    codeVersion: typeof ORGANIZATION_DESIGN_PACKAGE_CODE_VERSION;
    slug: string;
    name: string;
    description: string | null;
    extraInstructions: string | null;
};












export const MAX_THEME_TOTAL_BYTES = 100 * 1024 * 1024;
export const MAX_THEME_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_THEME_PACKAGE_BYTES = MAX_THEME_TOTAL_BYTES + 10 * 1024 * 1024;

export type ThemeLimitViolation = { bytes: number; limit: number };

export const getThemeTotalBytes = (
    files: Pick<ApiOrganizationDesignFile, 'sizeBytes'>[],
): number => files.reduce((sum, f) => sum + f.sizeBytes, 0);





export const checkThemeLimits = (
    files: Pick<ApiOrganizationDesignFile, 'sizeBytes'>[],
): ThemeLimitViolation | null => {
    const bytes = getThemeTotalBytes(files);
    if (bytes > MAX_THEME_TOTAL_BYTES) {
        return { bytes, limit: MAX_THEME_TOTAL_BYTES };
    }
    return null;
};

const formatThemeMb = (bytes: number): string =>
    `${Math.round(bytes / (1024 * 1024))} MB`;

export const themeLimitMessage = (
    violation: ThemeLimitViolation,
    themeName: string | null,
): string => {
    const label = themeName ? `Theme "${themeName}"` : 'This theme';
    return `${label} totals ${formatThemeMb(
        violation.bytes,
    )} of assets, above the limit of ${formatThemeMb(
        violation.limit,
    )}. Remove some assets and try again.`;
};
