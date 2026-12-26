// @ts-nocheck
import { z } from 'zod';
import type { EmbedContent, OssEmbed } from '../../types/auth';
import type { Dashboard } from '../../types/dashboard';
import type { OrganizationColorPalette } from '../../types/organization';
import assertUnreachable from '../../utils/assertUnreachable';


export type Embed = OssEmbed;

export type DecodedEmbed = Omit<Embed, 'encodedSecret'> & {
    encodedSecret: undefined;
    secret: string;
};



export type CreateEmbedRequestBody = {
    dashboardUuids?: string[];
    chartUuids?: string[];
    appUuids?: string[];
};

export type UpdateEmbed = {
    dashboardUuids: string[];
    allowAllDashboards: boolean;

    chartUuids?: string[];
    allowAllCharts?: boolean;
    allowAllApps?: boolean;
    appUuids?: string[];
};

export type GetEmbedDashboardRequest = {
    paletteUuid?: string;
};

export enum FilterInteractivityValues {
    some = 'some',
    all = 'all',
    none = 'none',
}

export const FilterInteractivityValuesSchema = z.enum([
    FilterInteractivityValues.some,
    FilterInteractivityValues.all,
    FilterInteractivityValues.none,
]);

export const DashboardFilterInteractivityOptionsSchema = z.object({
    enabled: z.union([z.boolean(), FilterInteractivityValuesSchema]),

    allowedFilters: z.array(z.string()).nullish(),
    hidden: z.boolean().optional(),


    canAddFilters: z.boolean().optional(),
});

export type DashboardFilterInteractivityOptions = z.infer<
    typeof DashboardFilterInteractivityOptionsSchema
>;

export const ParameterInteractivityOptionsSchema = z.object({
    enabled: z.boolean(),
});

export type ParameterInteractivityOptions = z.infer<
    typeof ParameterInteractivityOptionsSchema
>;


export const InteractivityOptionsSchema = z.object({
    dashboardFiltersInteractivity:
        DashboardFilterInteractivityOptionsSchema.optional(),
    parameterInteractivity: ParameterInteractivityOptionsSchema.optional(),
    canExportCsv: z.boolean().optional(),


    canExportDashboardCsv: z.boolean().optional(),
    canExportImages: z.boolean().optional(),
    canExportPagePdf: z.boolean().optional(),
    canDateZoom: z.boolean().optional(),
    canExplore: z.boolean().optional(),
    canViewUnderlyingData: z.boolean().optional(),







    canViewDataApps: z.boolean().optional(),

    stickyHeader: z.boolean().optional(),
});

export type InteractivityOptions = z.infer<typeof InteractivityOptionsSchema>;

export type EmbedSelectedColorPalette = Pick<
    OrganizationColorPalette,
    'colors' | 'darkColors'
>;

export type EmbedDashboard = Dashboard &
    InteractivityOptions & {
        selectedPalette?: EmbedSelectedColorPalette | null;
    };

export const ChartInteractivityOptionsSchema = z.object({
    scopes: z.array(z.string()).optional(),
    canExportCsv: z.boolean().optional(),
    canExportImages: z.boolean().optional(),
    canViewUnderlyingData: z.boolean().optional(),
});

export type ChartInteractivityOptions = z.infer<
    typeof ChartInteractivityOptionsSchema
>;

export type EmbedWriteActions = {
    serviceAccountUserUuid?: string;
    userUuid?: string;
    spaceUuid: string;

    permissionsMode?: 'default' | 'roles';
};

export const EmbedWriteActionsSchema: z.ZodType<EmbedWriteActions> = z
    .object({
        serviceAccountUserUuid: z.string().uuid().optional(),
        userUuid: z.string().uuid().optional(),
        spaceUuid: z.string().uuid(),
        permissionsMode: z.enum(['default', 'roles']).optional(),
    })
    .refine(
        ({ serviceAccountUserUuid, userUuid }) =>
            serviceAccountUserUuid !== undefined || userUuid !== undefined,
        {
            message:
                'Either serviceAccountUserUuid or userUuid is required for write actions',
        },
    );

export const EmbedJwtSchema = z
    .object({
        userAttributes: z.record(z.string(), z.unknown()).optional(),
        user: z
            .object({
                externalId: z.string().nullish(),
                email: z.string().nullish(),
            })
            .optional(),
        content: z.union([
            z
                .object({
                    type: z.literal('dashboard'),
                    projectUuid: z.string().optional(),
                    dashboardUuid: z.string(),
                    isPreview: z.boolean().optional(),
                })
                .merge(InteractivityOptionsSchema),
            z
                .object({
                    type: z.literal('dashboard'),
                    projectUuid: z.string().optional(),
                    dashboardSlug: z.string(),
                    isPreview: z.boolean().optional(),
                })
                .merge(InteractivityOptionsSchema),
            z
                .object({
                    type: z.literal('chart'),
                    projectUuid: z.string().optional(),
                    contentId: z.string(),
                    isPreview: z.boolean().optional(),
                })
                .merge(ChartInteractivityOptionsSchema),
            z.object({
                type: z.literal('dataApp'),
                projectUuid: z.string().optional(),
                appUuid: z.string(),
                isPreview: z.boolean().optional(),
            }),
            z.object({
                type: z.literal('aiAgent'),
                projectUuid: z.string().optional(),
                agentUuid: z.string(),
                canExplore: z.boolean().optional(),
            }),
            z.object({
                type: z.literal('metricsCatalog'),
                projectUuid: z.string().optional(),
                canExplore: z.boolean().optional(),
            }),
            z.object({
                type: z.literal('apiAccess'),
                projectUuid: z.string().optional(),
                serviceAccountUserUuid: z.string().uuid(),
            }),
        ]),
        writeActions: EmbedWriteActionsSchema.optional(),
        iat: z.number().optional(),
        exp: z.number(),
    })
    .describe(
        'Configuration file for generating a CSV file from a query with metrics and dimensions',
    );

export type EmbedJwt = z.infer<typeof EmbedJwtSchema>;


export type CommonEmbedJwtContent = {
    type: 'dashboard';
    projectUuid?: string;
    isPreview?: boolean;
    dashboardFiltersInteractivity?: {
        enabled: FilterInteractivityValues | boolean;
        allowedFilters?: string[] | null;

        hidden?: boolean;


        canAddFilters?: boolean;
    };
    parameterInteractivity?: {
        enabled: boolean;
    };
    canExportCsv?: boolean;
    canExportDashboardCsv?: boolean;
    canExportImages?: boolean;
    canDateZoom?: boolean;
    canExportPagePdf?: boolean;
    canExplore?: boolean;
    canViewUnderlyingData?: boolean;
    canViewDataApps?: boolean;
    stickyHeader?: boolean;
};

type CommonChartEmbedJwtContent = {
    type: 'chart';
    projectUuid?: string;
    isPreview?: boolean;
    scopes?: string[];
    dashboardFiltersInteractivity?: undefined;
    parameterInteractivity?: undefined;
    canExportCsv?: boolean;
    canExportImages?: boolean;
    canViewUnderlyingData?: boolean;
};

type EmbedJwtContentDashboardUuid = CommonEmbedJwtContent & {
    dashboardUuid: string;
};

type EmbedJwtContentDashboardSlug = CommonEmbedJwtContent & {
    dashboardSlug: string;
};

export type EmbedJwtContentChart = CommonChartEmbedJwtContent & {
    contentId: string;
};





type CommonDataAppEmbedJwtContent = {
    type: 'dataApp';
    projectUuid?: string;
    isPreview?: boolean;
    dashboardFiltersInteractivity?: undefined;
    parameterInteractivity?: undefined;
};

export type EmbedJwtContentDataApp = CommonDataAppEmbedJwtContent & {
    appUuid: string;
};

export type EmbedJwtContentAiAgent = {
    type: 'aiAgent';
    projectUuid?: string;
    agentUuid: string;
    canExplore?: boolean;
};

export type EmbedJwtContentMetricsCatalog = {
    type: 'metricsCatalog';
    projectUuid?: string;
    canExplore?: boolean;
};

export type EmbedJwtContentApiAccess = {
    type: 'apiAccess';
    projectUuid?: string;
    serviceAccountUserUuid: string;
};

export type CreateEmbedJwt = {
    content:
        | EmbedJwtContentDashboardUuid
        | EmbedJwtContentDashboardSlug
        | EmbedJwtContentChart
        | EmbedJwtContentDataApp
        | EmbedJwtContentAiAgent
        | EmbedJwtContentMetricsCatalog
        | EmbedJwtContentApiAccess;
    writeActions?: EmbedWriteActions;
    userAttributes?: { [key: string]: string };
    user?: {
        email?: string;
        externalId?: string;
    };
    expiresIn?: string;
    iat?: number;
    exp?: number;
};

export function isDashboardUuidContent(
    content: CreateEmbedJwt['content'],
): content is EmbedJwtContentDashboardUuid {
    return content.type === 'dashboard' && 'dashboardUuid' in content;
}

export function isDashboardSlugContent(
    content: CreateEmbedJwt['content'],
): content is EmbedJwtContentDashboardSlug {
    return content.type === 'dashboard' && 'dashboardSlug' in content;
}

export function isChartContent(
    content: CreateEmbedJwt['content'],
): content is EmbedJwtContentChart {
    return content.type === 'chart';
}

export function isAiAgentContent(
    content: CreateEmbedJwt['content'],
): content is EmbedJwtContentAiAgent {
    return content.type === 'aiAgent';
}

export function isDashboardContent(
    content: CreateEmbedJwt['content'] | EmbedContent,
): content is EmbedJwtContentDashboardUuid | EmbedJwtContentDashboardSlug {
    return content.type === 'dashboard';
}

export type EmbedUrl = {
    url: string;
};


export function getFilterInteractivityValue(
    enabled: DashboardFilterInteractivityOptions['enabled'],
) {
    if (typeof enabled === 'boolean') {
        return enabled
            ? FilterInteractivityValues.all
            : FilterInteractivityValues.none;
    }

    return enabled;
}

export function isFilterInteractivityEnabled(
    filterInteractivityOptions?: DashboardFilterInteractivityOptions,
) {
    if (!filterInteractivityOptions) return false;

    const filterInteractivityValue = getFilterInteractivityValue(
        filterInteractivityOptions.enabled,
    );

    switch (filterInteractivityValue) {
        case FilterInteractivityValues.some:
            return (
                filterInteractivityOptions.allowedFilters &&
                filterInteractivityOptions.allowedFilters.length > 0
            );
        case FilterInteractivityValues.all:
            return true;
        case FilterInteractivityValues.none:
            return false;
        default:
            return assertUnreachable(
                filterInteractivityValue,
                `Unknown FilterInteractivityValue ${filterInteractivityValue}`,
            );
    }
}

export function canAddDashboardFiltersInEmbed(
    filterInteractivityOptions?: DashboardFilterInteractivityOptions,
): boolean {
    return (
        !!isFilterInteractivityEnabled(filterInteractivityOptions) &&
        filterInteractivityOptions?.canAddFilters === true
    );
}

export function isParameterInteractivityEnabled(
    parameterInteractivityOptions?: ParameterInteractivityOptions,
): boolean {
    return parameterInteractivityOptions?.enabled ?? false;
}
