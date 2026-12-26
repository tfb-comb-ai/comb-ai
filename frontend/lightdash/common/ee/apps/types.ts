// @ts-nocheck
import { z } from 'zod';
import { type ReadyQueryResultsPage } from '../../types/api';
import { type ApiSuccess, type ApiSuccessEmpty } from '../../types/api/success';
import { type ContentVerificationInfo } from '../../types/contentVerification';
import {
    type DashboardConfig,
    type DashboardTab,
    type DashboardTile,
} from '../../types/dashboard';
import { type CustomFormat } from '../../types/field';
import { type DashboardFilters } from '../../types/filter';
import {
    type KnexPaginateArgs,
    type KnexPaginatedData,
} from '../../types/knex-paginate';
import { type MetricQuery } from '../../types/metricQuery';
import { type DashboardParameters } from '../../types/parameters';
import { type ResultRow } from '../../types/results';
import {
    type ChartConfig,
    type DataAppVizFieldMapping,
    type SavedChart,
} from '../../types/savedCharts';
import assertUnreachable from '../../utils/assertUnreachable';
import { toLlmJsonSchema } from '../../utils/zodJsonSchema';
import { type DataAppAutoAnalysis } from './analysis';
import { type ChartTypeIcon } from './chartTypeIcons';
import {
    type DataAppVizConfigOption,
    type DataAppVizOptionValue,
    type DataAppVizPaletteDeclaration,
} from './dataAppVizConfigOptions';

export type {
    DataAppVizConfigOption,
    DataAppVizConfigOptionType,
    DataAppVizOptionValue,
    DataAppVizPaletteDeclaration,
} from './dataAppVizConfigOptions';








export const APP_VERSION_STAGE_ORDER = [
    'pending',
    'sandbox',
    'catalog',
    'compact',
    'generating',
    'building',
    'packaging',
    'ready',
] as const;

export const APP_VERSION_TERMINAL_STATUSES = ['ready', 'error'] as const;





export type DataAppCompactionResult =
    | 'success'
    | 'failed'
    | 'error'

    | 'interrupted';







export const APP_VERSION_CANCELLED_BY_USER = 'Cancelled by user';

export type AppVersionStatus =
    | (typeof APP_VERSION_STAGE_ORDER)[number]
    | 'error';

export const isAppVersionInProgress = (status: AppVersionStatus): boolean =>
    !(APP_VERSION_TERMINAL_STATUSES as readonly string[]).includes(status);









export const getAppDisplayName = (name: string, appUuid: string): string =>
    name.trim().length > 0 ? name : `Untitled app ${appUuid.slice(0, 8)}`;

export type ApiGenerateAppResponse = ApiSuccess<{
    appUuid: string;
    version: number;
}>;

export type ApiAppFileUploadResponse = ApiSuccess<{
    fileId: string;

    imageId: string;

    filename: string;

    mimeType: string;
}>;


export type ApiAppImageUploadResponse = ApiAppFileUploadResponse;





export const MAX_APP_FILES_PER_VERSION = 10;


export const DATA_APP_VIZ_TEMPLATE = 'data_app_viz' as const;

export const DATA_APP_TEMPLATES = [
    'dashboard',
    'slideshow',
    'pdf',
    'custom',
    DATA_APP_VIZ_TEMPLATE,
] as const;
export type DataAppTemplate = (typeof DATA_APP_TEMPLATES)[number];

export const DATA_APP_CREATION_EXPERIENCES = [
    'app_builder',
    'explorer_chart_config',
    'chart_type_builder',
    'ai_agent',
    'mcp',
] as const;
export type DataAppCreationExperience =
    (typeof DATA_APP_CREATION_EXPERIENCES)[number];


export const DATA_APP_CODING_AGENTS = ['claude', 'codex'] as const;
export type DataAppCodingAgent = (typeof DATA_APP_CODING_AGENTS)[number];







export const DATA_APP_CLAUDE_MODELS = ['opus', 'sonnet', 'haiku'] as const;
export type DataAppClaudeModel = (typeof DATA_APP_CLAUDE_MODELS)[number];
export const DEFAULT_DATA_APP_CLAUDE_MODEL: DataAppClaudeModel = 'sonnet';







export const DATA_APP_CODEX_MODELS = [
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-5.6-luna',
] as const;
export type DataAppCodexModel = (typeof DATA_APP_CODEX_MODELS)[number];
export const DEFAULT_DATA_APP_CODEX_MODEL: DataAppCodexModel = 'gpt-5.6-terra';

export type DataAppCodingAgentModel = DataAppClaudeModel | DataAppCodexModel;





export type DataAppClaudeEffort = 'low' | 'high';






export type DataAppModelVisibility = Partial<
    Record<DataAppClaudeModel, boolean>
>;

export const getVisibleDataAppClaudeModels = (
    visibility: DataAppModelVisibility | null | undefined,
): DataAppClaudeModel[] =>
    DATA_APP_CLAUDE_MODELS.filter((model) => visibility?.[model] !== false);








const DATA_APP_CLAUDE_MODEL_FALLBACK_ORDER: readonly DataAppClaudeModel[] = [
    'sonnet',
    'haiku',
    'opus',
];









export const resolveDefaultDataAppClaudeModel = (
    visibleModels: readonly DataAppClaudeModel[],
): DataAppClaudeModel | null => {
    if (visibleModels.includes(DEFAULT_DATA_APP_CLAUDE_MODEL)) {
        return DEFAULT_DATA_APP_CLAUDE_MODEL;
    }
    return (
        DATA_APP_CLAUDE_MODEL_FALLBACK_ORDER.find((model) =>
            visibleModels.includes(model),
        ) ?? null
    );
};

export const resolveDefaultVisibleDataAppClaudeModel = (
    visibility: DataAppModelVisibility | null | undefined,
): DataAppClaudeModel | null =>
    resolveDefaultDataAppClaudeModel(getVisibleDataAppClaudeModels(visibility));







export type AppChartReference = {
    uuid: string;
    includeSampleData: boolean;



    linkLive?: boolean;
};






export type AppDashboardReference = {
    uuid: string;
    includeSampleData: boolean;
};







export type DashboardBlueprint = {
    dashboardUuid: string;
    name: string;
    description: string | null;

    tabs: DashboardTab[];




    tiles: DashboardTile[];
    filters: DashboardFilters;
    parameters: DashboardParameters | null;
    config: DashboardConfig | null;
};







export type AppExternalConnectionReference = {
    externalConnectionUuid: string;
    alias: string;
};






export type AppClarification = {
    question: string;
    answer: string;
};






export const formatPromptWithClarifications = (
    prompt: string,
    clarifications: AppClarification[] | undefined,
): string => {
    if (!clarifications || clarifications.length === 0) return prompt;
    const qa = clarifications
        .map(
            (c, i) =>
                `${i + 1}. Q: ${c.question.trim()}\n   A: ${c.answer.trim()}`,
        )
        .join('\n');
    return `${prompt}\n\nClarifications:\n${qa}`;
};


export type AppVizBuildContext = {
    schema?: DataAppVizSchema;
    fieldMapping?: DataAppVizFieldMapping;
    elementReferences?: string[];
    sampleRows?: Record<string, string>[];
};

export const MAX_APP_VIZ_BUILD_SAMPLE_ROWS = 10;
export const MAX_APP_VIZ_BUILD_SAMPLE_FIELDS = 20;
export const MAX_APP_VIZ_BUILD_SAMPLE_CELL_CHARS = 500;
export const MAX_APP_VIZ_BUILD_ELEMENT_REFS = 5;

export type GenerateAppRequestBody = {
    prompt: string;
    template?: DataAppTemplate;

    vizContext?: AppVizBuildContext;


    creationExperience?: DataAppCreationExperience;

    imageIds?: string[];


    fileIds?: string[];
    appUuid?: string;
    charts?: AppChartReference[];
    dashboard?: AppDashboardReference;
    clarifications?: AppClarification[];




    spaceUuid?: string;




    claudeModel?: DataAppClaudeModel;


    codexModel?: DataAppCodexModel;





    designUuid?: string | null;





    externalConnections?: AppExternalConnectionReference[];
};

export type ApiClarifyAppRequest = {
    prompt: string;
    template?: DataAppTemplate;






    charts?: AppChartReference[];
    dashboard?: AppDashboardReference;

    imageIds?: string[];
    fileIds?: string[];
};

export type ApiClarifyAppResponse = ApiSuccess<{
    questions: string[];
}>;

export type ApiPreviewTokenResponse = ApiSuccess<{
    token: string;
}>;

export type AppVersionImageResource = {
    imageId: string;
};







export type AppVersionFileResource = {
    fileId: string;
    filename: string;
    mimeType: string;
};

export type AppVersionChartResource = {
    chartUuid: string;
    chartName: string;
    chartKind: string | null;


    linkLive?: boolean;
};

export type AppVersionExternalConnectionResource = {
    externalConnectionUuid: string;
    name: string;
    alias: string;
};

export type AppVersionDesignSnapshot = {
    designUuid: string;
    name: string;
    fileCount: number;
};

export type AppVersionResources = {
    images: AppVersionImageResource[];


    creationExperience?: DataAppCreationExperience;


    files?: AppVersionFileResource[];
    charts: AppVersionChartResource[];
    externalConnections?: AppVersionExternalConnectionResource[];
    dashboardName: string | null;




    dashboardUuid?: string | null;




    clarifications: AppClarification[];




    claudeModel?: DataAppClaudeModel;


    codexModel?: DataAppCodexModel;




    design?: AppVersionDesignSnapshot | null;




    vizSchema?: DataAppVizSchema | null;
};

export type AppVersionDependencyEntry = {
    name: string;
    version: string;
};



export type AppVersionDependencies = {

    custom: AppVersionDependencyEntry[];

    lockfileHash: string;
};

export type ApiAppImageUrlResponse = ApiSuccess<{
    imageUrl: string;
}>;

export type ApiAppThumbnailUrlResponse = ApiSuccess<{
    thumbnailUrl: string;
}>;





export type AppVersionStatusHistoryEntryKind = 'stage' | 'thinking' | 'tool';




export type AppVersionStatusHistoryEntry = {
    message: string;

    timestamp: string;
    kind: AppVersionStatusHistoryEntryKind;
};


export const APP_THREAD_ORIGINS = ['builder', 'ai_thread', 'import'] as const;
export type AppThreadOrigin = (typeof APP_THREAD_ORIGINS)[number];


export type AppThread = {
    uuid: string;

    number: number;
    createdAt: Date;
};

export type ApiAppVersionSummary = {
    version: number;


    threadUuid: string;
    threadNumber: number;
    prompt: string;
    status: AppVersionStatus;
    statusMessage: string | null;


    statusHistory: AppVersionStatusHistoryEntry[];



    error: string | null;
    createdAt: Date;



    statusUpdatedAt: Date | null;



    createdByUser: {
        userUuid: string;
        firstName: string;
        lastName: string;
    } | null;
    resources: AppVersionResources | null;


    dependencies?: { custom: AppVersionDependencyEntry[] };
};

export type ApiGetAppResponse = ApiSuccess<{
    appUuid: string;
    name: string;
    description: string;
    createdByUserUuid: string;
    spaceUuid: string | null;
    spaceName: string | null;

    template: Exclude<DataAppTemplate, 'custom'> | null;
    pinnedListUuid: string | null;
    pinnedListOrder: number | null;
    slug: string;
    views: number;

    currentThread: AppThread;
    versions: ApiAppVersionSummary[];
    hasMore: boolean;



    latestReadyVersion: number | null;


    registrySlug: string | null;


    icon: ChartTypeIcon | null;
    verification: ContentVerificationInfo | null;


    autoAnalysis: DataAppAutoAnalysis;
}>;

export type ApiUpdateAppRequest = {
    name?: string;
    description?: string;

    icon?: ChartTypeIcon | null;
    autoAnalysis?: DataAppAutoAnalysis;
};

export type ApiUpdateAppResponse = ApiSuccess<{
    appUuid: string;
    name: string;
    description: string;
    icon: ChartTypeIcon | null;
    autoAnalysis: DataAppAutoAnalysis;
}>;

export type ApiCancelAppVersionResponse = ApiSuccessEmpty;

export type ApiRestoreAppVersionResponse = ApiSuccess<{
    appUuid: string;
    version: number;
}>;

export type ApiDuplicateAppRequest = {
    name?: string;
};

export type ApiDuplicateAppResponse = ApiSuccess<{
    appUuid: string;
    slug: string;
    version: number;
}>;





export type UpgradeCandidateFeature = {
    key: string;
    label: string;
    description: string;


    wiring?: string;
};

export const APP_UPGRADE_PROMPT_LABEL = 'Upgrade to the latest app template';











export type UpgradeAppRequestBody = {
    reportedSdkVersion?: string;
    reportedFeatures?: string[];
    candidateFeatures?: UpgradeCandidateFeature[];
};

export type ApiUpgradeAppResponse = ApiSuccess<{
    appUuid: string;
    version: number;
}>;

export type PromoteAppAction = 'create' | 'update';





export type PromoteAppDiff = {


    action: PromoteAppAction;
    upstreamProjectUuid: string;
    upstreamProjectName: string;

    upstreamAppUuid: string | null;


    space: { name: string; path: string } | null;
};

export type ApiPromoteAppDiffResponse = ApiSuccess<PromoteAppDiff>;

export type ApiPromoteAppResponse = ApiSuccess<{
    appUuid: string;
    projectUuid: string;
    version: number;
    action: PromoteAppAction;
}>;

export type ApiDeleteAppResponse = ApiSuccessEmpty;

export type ApiAppSummary = {
    appUuid: string;
    name: string;
    description: string;
    projectUuid: string;
    projectName: string;
    spaceUuid: string | null;
    spaceName: string | null;
    createdAt: Date;
    lastVersionNumber: number | null;
    lastVersionStatus: AppVersionStatus | null;
};

export type MyAppsSortBy = 'createdAt' | 'latestActivity';






export type DataAppVizsFilter = 'exclude' | 'only';


export type EmbedProjectApp = {
    appUuid: string;
    name: string;


    slug: string;




    template?: Exclude<DataAppTemplate, 'custom'> | null;
};

export type ApiEmbedProjectAppsResponse = ApiSuccess<EmbedProjectApp[]>;











export type ChartSampleData =
    | {
          status: 'available';
          rows: Record<string, string>[];
          truncated: boolean;
      }
    | {
          status: 'unavailable';
          reason: string;
      };

export type ChartReference = {
    chartName: string;
    chartDescription: string;
    exploreName: string;
    metricQuery: MetricQuery;


    chartConfig: ChartConfig;

    pivotConfig: NonNullable<SavedChart['pivotConfig']> | null;
    sampleData: ChartSampleData | null;


    chartUuid: string;

    linked: boolean;
};

export type ApiMyAppsResponse = ApiSuccess<{
    data: ApiAppSummary[];
    pagination?: KnexPaginateArgs & {
        totalPageCount: number;
        totalResults: number;
    };
}>;











export type DataAppGenerationUsage = {
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheCreationInputTokens: number;
    numTurns: number;
    durationApiMs: number;
    costUsd: number | null;
};






export type DataAppActivityEvent = {
    appUuid: string;
    appName: string;


    appDeleted: boolean;



    template: Exclude<DataAppTemplate, 'custom'> | null;

    version: number;
    status: AppVersionStatus;
    prompt: string;
    codingAgent: DataAppCodingAgent;
    codingAgentModel: DataAppCodingAgentModel;


    claudeModel?: DataAppClaudeModel;
    createdAt: Date;
    projectUuid: string;
    projectName: string;

    user: {
        userUuid: string;
        firstName: string;
        lastName: string;
    } | null;


    usage: DataAppGenerationUsage | null;
};

export type DataAppActivityFilters = {
    projectUuids?: string[];
    userUuids?: string[];



    models?: DataAppCodingAgentModel[];

    dateFrom?: string;
    dateTo?: string;


    dataAppVizsFilter?: DataAppVizsFilter;
};

export type ApiDataAppActivityResponse = ApiSuccess<{
    data: DataAppActivityEvent[];
    pagination?: KnexPaginateArgs & {
        totalPageCount: number;
        totalResults: number;
    };
}>;







export type DataAppVizFieldType = 'dimension' | 'metric' | 'series' | 'column';
export type DataAppVizField = {
    name: string;
    label: string;
    type: DataAppVizFieldType;
    required: boolean;

    multiple?: boolean;

    description?: string;

    examples?: Array<string | number | boolean | null>;
};


export type DataAppVizSchema = {
    fields: DataAppVizField[];
    configOptions: DataAppVizConfigOption[];

    colorPalette: DataAppVizPaletteDeclaration | null;

    inputGuidance?: string;
};

const uniqueNames = <T extends { name: string }>(arr: T[]): boolean =>
    new Set(arr.map((a) => a.name)).size === arr.length;

export const MAX_DATA_APP_VIZ_FIELD_DESCRIPTION_LENGTH = 160;

const optionalInputHelp = (maxLength?: number) => {
    const text = z.string().trim();
    return (maxLength === undefined ? text : text.max(maxLength))
        .nullable()
        .transform((value) => value || undefined)
        .optional();
};

const nullableOptionalFieldExamples = () =>
    z
        .array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
        .nullable()
        .transform((value) => value ?? undefined)
        .optional();

const vizInputGuidance = (strict: boolean) =>
    optionalInputHelp(strict ? 200 : undefined).describe(
        strict
            ? 'Optional setup guidance in at most two short, plain sentences (maximum 200 characters). Describe the expected rows, ordering where relevant, and how to change a query that has a different shape.'
            : 'Optional setup guidance describing the expected rows, ordering, and how to adapt a query with a different shape.',
    );

const optionBase = {
    name: z
        .string()
        .min(1)
        .describe(
            'Key the component reads from `options`. Unique across options, no spaces.',
        ),
    label: z
        .string()
        .describe('Human label shown next to the control in the config panel.'),
    group: z
        .string()
        .nullable()
        .transform((value) => value ?? undefined)
        .optional()
        .describe(
            'Optional tab name. Options sharing a group are rendered in the same config tab; ungrouped options share a default tab.',
        ),
};

const vizField = (strict: boolean) =>
    z.object({
        name: z
            .string()
            .min(1)
            .describe(
                'Key the component reads from `fieldMapping`. Unique across fields, no spaces.',
            ),
        label: z
            .string()
            .describe('Human label shown in the field-mapping UI.'),
        type: z
            .enum(['dimension', 'metric', 'series', 'column'])
            .describe(
                'dimension = a category/grouping column, metric = a numeric measure, series = a dimension used to split or colour the chart, column = any result column (metric or dimension) — use when the chart handles non-numeric values.',
            ),
        required: z
            .boolean()
            .describe(
                'false only when the chart still renders with this field unmapped.',
            ),
        multiple: z
            .boolean()
            .nullable()
            .transform((value) => value ?? undefined)
            .optional()
            .describe(
                'Whether this slot accepts an ordered collection of fields. Omit or set false for one field.',
            ),
        description: optionalInputHelp(
            strict ? MAX_DATA_APP_VIZ_FIELD_DESCRIPTION_LENGTH : undefined,
        ).describe(
            strict
                ? 'Optional mapping help in one or two short, plain sentences (maximum 160 characters). Explain what this field represents and how to choose it, without naming a particular query.'
                : 'Optional reusable mapping help explaining what this field represents.',
        ),
    });

const vizFieldsDescription =
    'Every data column the component reads. Declare exactly what you read — no more, no less.';

const vizFieldsForRead = z
    .array(
        vizField(false).extend({
            examples: nullableOptionalFieldExamples().describe(
                'Optional legacy scalar display examples for this field. Each value stands alone.',
            ),
        }),
    )
    .describe(vizFieldsDescription);

const vizFieldsForGeneration = z
    .array(vizField(true))
    .describe(vizFieldsDescription);

const vizConfigOptions = z.array(
    z.discriminatedUnion('type', [
        z.object({
            ...optionBase,
            type: z.literal('boolean'),
            default: z
                .boolean()
                .describe('Value used until the viewer changes it.'),
        }),
        z.object({
            ...optionBase,
            type: z.literal('select'),
            choices: z
                .array(
                    z.object({
                        value: z
                            .string()
                            .describe('Value delivered on `options`.'),
                        label: z.string().describe('Human label in the list.'),
                    }),
                )
                .min(1)
                .describe('The selectable choices; at least one.'),
            default: z
                .string()
                .describe('One of the declared choice `value`s.'),
        }),
        z.object({
            ...optionBase,
            type: z.literal('number'),
            default: z
                .number()
                .describe('Value used until the viewer changes it.'),
            min: z
                .number()
                .nullable()
                .transform((value) => value ?? undefined)
                .optional()
                .describe('Optional lower bound.'),
            max: z
                .number()
                .nullable()
                .transform((value) => value ?? undefined)
                .optional()
                .describe('Optional upper bound.'),
        }),
        z.object({
            ...optionBase,
            type: z.literal('text'),
            default: z
                .string()
                .describe('Value used until the viewer changes it.'),
        }),
        z.object({
            ...optionBase,
            type: z.literal('color'),
            default: z
                .string()
                .describe('Hex colour used until the viewer changes it.'),
        }),
    ]),
);

const vizColorPalette = z
    .object({
        group: z
            .string()
            .nullable()
            .transform((value) => value ?? undefined)
            .optional()
            .describe(
                'Optional tab name, matching a config option `group`. The picker gets its own tab when no option shares it.',
            ),
    })
    .nullable()
    .describe(
        'Declare this when the component colours anything from `colorPalette`. It surfaces the standard Lightdash palette picker, so the viz inherits the same colours as the charts around it. Not a config option: the chosen colours arrive on `colorPalette`, never on `options`. Null when the component colours nothing.',
    );




export const dataAppVizSchema = z.object({
    fields: vizFieldsForRead.refine(uniqueNames, 'duplicate field name'),
    configOptions: vizConfigOptions
        .default([])
        .refine(uniqueNames, 'duplicate option name'),
    colorPalette: vizColorPalette.default(null),
    inputGuidance: vizInputGuidance(false),
});




export const dataAppVizGenerationSchema = z.object({
    fields: vizFieldsForGeneration.refine(uniqueNames, 'duplicate field name'),
    configOptions: vizConfigOptions
        .refine(uniqueNames, 'duplicate option name')
        .describe(
            'Every setting the viewer can change from the chart config panel without regenerating the viz — one per literal the component would otherwise hardcode: what it shows or hides, which variant it picked, and the numbers and labels it wrote in. Each `name` must be a key the component reads from `options`. Series colours are not among them: declare `colorPalette` instead. Empty is only right for a component that hardcodes nothing a viewer would want different.',
        ),
    colorPalette: vizColorPalette,
    inputGuidance: vizInputGuidance(true),
});



type AssertMutuallyAssignable<A, B> = [A] extends [B]
    ? [B] extends [A]
        ? true
        : never
    : never;
type AssertAssignable<A, B> = [A] extends [B] ? true : never;
const dataAppVizSchemaMatchesApiType: AssertMutuallyAssignable<
    z.infer<typeof dataAppVizSchema>,
    DataAppVizSchema
> = true;
void dataAppVizSchemaMatchesApiType;


const dataAppVizGenerationSchemaIsPersistable: AssertAssignable<
    z.infer<typeof dataAppVizGenerationSchema>,
    DataAppVizSchema
> = true;
void dataAppVizGenerationSchemaIsPersistable;








type JsonSchemaObject = Record<string, unknown>;

const isJsonSchemaObject = (value: unknown): value is JsonSchemaObject =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const makeOpenAiStrict = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value.map(makeOpenAiStrict);
    }
    if (!isJsonSchemaObject(value)) {
        return value;
    }

    const schema = Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
            key,
            makeOpenAiStrict(child),
        ]),
    );
    if (!isJsonSchemaObject(schema.properties)) {
        return schema;
    }

    const required = new Set(
        Array.isArray(schema.required) ? schema.required : [],
    );
    const properties = Object.fromEntries(
        Object.entries(schema.properties).map(([property, propertySchema]) => [
            property,
            required.has(property)
                ? propertySchema
                : { anyOf: [propertySchema, { type: 'null' }] },
        ]),
    );

    return {
        ...schema,
        properties,
        required: Object.keys(properties),
    };
};

export const dataAppVizJsonSchema = makeOpenAiStrict(
    toLlmJsonSchema(dataAppVizGenerationSchema),
);


const matchesDeclaredType = (
    option: DataAppVizConfigOption,
    value: DataAppVizOptionValue,
): boolean => {
    switch (option.type) {
        case 'boolean':
            return typeof value === 'boolean';
        case 'number':
            return typeof value === 'number';
        case 'select':

            return option.choices.some((choice) => choice.value === value);
        case 'text':
        case 'color':
            return typeof value === 'string';
        default:
            return assertUnreachable(
                option,
                'Unknown data app viz config option type',
            );
    }
};







export const getEffectiveOptionValue = <T extends DataAppVizConfigOption>(
    option: T,
    storedValue: DataAppVizOptionValue | undefined,
): T['default'] =>
    storedValue !== undefined && matchesDeclaredType(option, storedValue)
        ? (storedValue as T['default'])
        : option.default;






export const pruneDataAppVizOptionValues = (
    configOptions: DataAppVizConfigOption[],
    optionValues: Record<string, DataAppVizOptionValue>,
): Record<string, DataAppVizOptionValue> =>
    Object.fromEntries(
        configOptions.flatMap((option) => {
            const stored = optionValues[option.name];
            return stored !== undefined && matchesDeclaredType(option, stored)
                ? [[option.name, stored]]
                : [];
        }),
    );


export const getEffectiveOptionValues = (
    configOptions: DataAppVizConfigOption[],
    optionValues: Record<string, DataAppVizOptionValue>,
): Record<string, DataAppVizOptionValue> =>
    Object.fromEntries(
        configOptions.map((o) => [
            o.name,
            getEffectiveOptionValue(o, optionValues[o.name]),
        ]),
    );




export type DataAppViz = {
    dataAppVizUuid: string;
    slug: string;
    name: string;
    description: string;
    projectUuid: string;
    spaceUuid: string | null;
    schema: DataAppVizSchema | null;

    icon: ChartTypeIcon | null;
    createdAt: Date;
    createdByUserUuid: string;


    registrySlug: string | null;
};


export const isOfficialChartType = (
    viz: Pick<DataAppViz, 'registrySlug'>,
): boolean => viz.registrySlug !== null;

export type ApiListDataAppVizsResponse = ApiSuccess<
    KnexPaginatedData<DataAppViz[]>
>;
export type ApiGetDataAppVizResponse = ApiSuccess<DataAppViz>;

export type DataAppVizDeleteImpact = {
    chartCount: number;
};

export type ApiDataAppVizDeleteImpactResponse =
    ApiSuccess<DataAppVizDeleteImpact>;

export type DataAppVizUpgradeImpact = {
    chartCount: number;

    pinnedChartCount: number;
};

export type ApiDataAppVizUpgradeImpactResponse =
    ApiSuccess<DataAppVizUpgradeImpact>;

export type DataAppVizRenderMetadata =
    | {
          state: 'ready';
          version: number;
          schema: DataAppVizSchema;
          latestBuildInProgress: boolean;
      }
    | {
          state: 'building';
          latestBuildInProgress: true;
      }

    | {
          state: 'unavailable';
          latestBuildInProgress: false;
      }
    | {
          state: 'failed';
          latestBuildInProgress: false;
      };

export type ApiDataAppVizRenderMetadataResponse =
    ApiSuccess<DataAppVizRenderMetadata>;

export type ApiDataAppVizPreviewTokenResponse = ApiSuccess<{
    token: string;
}>;



export const APP_SDK_DATA_APP_VIZ_CONTEXT_MESSAGE =
    'lightdash:sdk:data-app-viz-context';




export const APP_SDK_VIZ_CONTEXT_REQUEST_MESSAGE =
    'lightdash:sdk:viz-context-request';



export type AppColorScheme = 'light' | 'dark';




export const APP_SDK_COLOR_SCHEME_MESSAGE = 'lightdash:sdk:theme';




export const APP_SDK_COLOR_SCHEME_REQUEST_MESSAGE =
    'lightdash:sdk:theme-request';



export const APP_SDK_INSIGHTS_MESSAGE = 'lightdash:sdk:insights';

export const APP_SDK_INSIGHTS_REQUEST_MESSAGE =
    'lightdash:sdk:insights-request';

export const APP_SDK_INSIGHT_ACTION_MESSAGE = 'lightdash:sdk:insight-action';

export const APP_SDK_MOUNTED_QUERIES_MESSAGE = 'lightdash:sdk:mounted-queries';

export type DataAppInsightAction =
    | { action: 'analyse' }
    | { action: 'investigate'; anomalyId: string }
    | { action: 'continue'; anomalyId: string };




export const APP_SDK_VIZ_UNDERLYING_DATA_PATH = '/__sdk/viz/underlying-data';




export const APP_SDK_VIZ_UNDERLYING_DATA_OPEN_PATH =
    '/__sdk/viz/underlying-data/open';




export type DataAppVizUnderlyingDataIntent = {
    row: ResultRow;
    metric: string;

    fieldId?: string;
    limit?: number | null;
};




export const APP_SDK_VIZ_DRILL_DOWN_PATH = '/__sdk/viz/drill-down';




export type DataAppVizDrillDownIntent = {
    row: ResultRow;
    metric: string;

    fieldId?: string;
};




export const APP_SDK_VIZ_POINT_MENU_PATH = '/__sdk/viz/point-menu';




export type DataAppVizPointMenuIntent = {
    row: ResultRow;
    metric: string;

    fieldId?: string;
    x: number;
    y: number;
};






export type DataAppVizFieldMetadata = {
    label: string;
    tableLabel?: string;
    format?: CustomFormat;
};











export type DataAppVizContext = {
    fieldMapping: Record<string, string | string[]>;
    fields: Record<string, DataAppVizFieldMetadata>;
    rows: ResultRow[];
    options: Record<string, DataAppVizOptionValue>;
    colorPalette: string[];
    seriesColors: Record<string, string>;
    valueColors: Record<string, Record<string, string>>;
    pivotDetails: ReadyQueryResultsPage['pivotDetails'];
    underlyingData: { enabled: boolean; openEnabled?: boolean };
    drillDown: { enabled: boolean };
    pointMenu: { enabled: boolean };
};
