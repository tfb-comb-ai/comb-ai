// @ts-nocheck
import { v4 as uuid } from 'uuid';
import { z } from 'zod';
import type { FilterGroup, Filters } from '../../../../types/filter';
import assertUnreachable from '../../../../utils/assertUnreachable';
import {
    customMetricsSchema,
    customMetricsSchemaTransformed,
} from '../customMetrics';
import {
    filterRuleSchema,
    filterRuleSchemaTransformed,
    filtersSchemaTransformed,
    filtersSchemaV2,
    numberFilterSchema,
} from '../filters';
import { tableCalcsSchema } from '../tableCalcs/tableCalcs';
import {
    chartConfigSchema,
    mergeConfigSchema,
    queryConfigBaseSchema,
} from '../tools/toolRunQueryArgs';
import { createToolSchema } from '../toolSchemaBuilder';
import visualizationMetadataSchema from '../visualizationMetadata';











const resolvedConnectorSchema = z.union([z.literal('and'), z.literal('or')]);

const resolvedFilterGroupSchema = z
    .object({
        connector: resolvedConnectorSchema,
        rules: z.array(filterRuleSchema).min(1),
    })
    .strict();

const resolvedNumberFilterGroupSchema = z
    .object({
        connector: resolvedConnectorSchema,
        rules: z.array(numberFilterSchema).min(1),
    })
    .strict();




export const filterExpressionResolvedFiltersSchemaV1 = filtersSchemaV2;

export const filterExpressionResolvedFiltersSchemaV2 = z
    .object({
        dimensions: resolvedFilterGroupSchema.nullable(),
        metrics: resolvedFilterGroupSchema.nullable(),
        tableCalculations: resolvedNumberFilterGroupSchema.nullable(),
    })
    .strict();

export const filterExpressionResolvedFiltersSchema = z.union([
    filterExpressionResolvedFiltersSchemaV2,
    filterExpressionResolvedFiltersSchemaV1,
]);

export type FilterExpressionResolvedFiltersV1 = z.infer<
    typeof filterExpressionResolvedFiltersSchemaV1
>;
export type FilterExpressionResolvedFiltersV2 = z.infer<
    typeof filterExpressionResolvedFiltersSchemaV2
>;
export type FilterExpressionResolvedFilters = z.infer<
    typeof filterExpressionResolvedFiltersSchema
>;

const resolvedFilterGroupTransformed = z
    .object({
        connector: resolvedConnectorSchema,
        rules: z.array(filterRuleSchemaTransformed).min(1),
    })
    .strict();

type ResolvedFilterGroupTransformed = z.infer<
    typeof resolvedFilterGroupTransformed
>;

const toFilterGroup = (
    group: ResolvedFilterGroupTransformed | null,
): FilterGroup => {
    if (group === null) return { id: uuid(), and: [] };
    switch (group.connector) {
        case 'and':
            return { id: uuid(), and: group.rules };
        case 'or':
            return { id: uuid(), or: group.rules };
        default:
            return assertUnreachable(
                group.connector,
                'Invalid resolved filter connector',
            );
    }
};

const filterExpressionResolvedFiltersSchemaV1Transformed =
    filtersSchemaTransformed;

const filterExpressionResolvedFiltersSchemaV2Transformed = z
    .object({
        dimensions: resolvedFilterGroupTransformed.nullable(),
        metrics: resolvedFilterGroupTransformed.nullable(),
        tableCalculations: resolvedFilterGroupTransformed.nullable(),
    })
    .strict()
    .transform(
        (data): Filters => ({
            dimensions: toFilterGroup(data.dimensions),
            metrics: toFilterGroup(data.metrics),
            tableCalculations: toFilterGroup(data.tableCalculations),
        }),
    );





export const filterExpressionResolvedFiltersSchemaTransformed = z.union([
    filterExpressionResolvedFiltersSchemaV2Transformed,
    filterExpressionResolvedFiltersSchemaV1Transformed,
]);

const resolvedQueryConfigSchema = queryConfigBaseSchema.extend({
    customMetrics: customMetricsSchema,
    tableCalculations: tableCalcsSchema,
    filters: filterExpressionResolvedFiltersSchema.nullable(),
});

const resolvedMergeSourceQueryConfigSchema = resolvedQueryConfigSchema.omit({
    limit: true,
    parameters: true,
    tableCalculations: true,
});

const resolvedMergeConfigSchema = mergeConfigSchema.unwrap().extend({
    additionalSources: z
        .array(
            z.object({
                id: z.string().min(1),
                queryConfig: resolvedMergeSourceQueryConfigSchema,
            }),
        )
        .length(1),
});




export const toolRunQueryExpressionResolvedArgsSchema = createToolSchema()
    .extend({
        ...visualizationMetadataSchema.shape,
        queryConfig: resolvedQueryConfigSchema,
        chartConfig: chartConfigSchema,
        mergeConfig: resolvedMergeConfigSchema.nullable().default(null),
    })
    .build();

export type ToolRunQueryExpressionResolvedArgs = z.infer<
    typeof toolRunQueryExpressionResolvedArgsSchema
>;

const resolvedQueryConfigInternalSchema = queryConfigBaseSchema.extend({
    customMetrics: customMetricsSchemaTransformed,
    tableCalculations: tableCalcsSchema,
    filters: filterExpressionResolvedFiltersSchemaTransformed,
});

const resolvedMergeSourceQueryConfigInternalSchema =
    resolvedQueryConfigInternalSchema.omit({
        limit: true,
        parameters: true,
        tableCalculations: true,
    });

const resolvedMergeConfigInternalSchema = mergeConfigSchema.unwrap().extend({
    additionalSources: z
        .array(
            z.object({
                id: z.string().min(1),
                queryConfig: resolvedMergeSourceQueryConfigInternalSchema,
            }),
        )
        .length(1),
});

const runQueryResolvedInternalSchema = z.object({
    ...visualizationMetadataSchema.shape,
    queryConfig: resolvedQueryConfigInternalSchema,
    chartConfig: chartConfigSchema.default(null),
    mergeConfig: resolvedMergeConfigInternalSchema.nullable().default(null),
});




export const toolRunQueryExpressionResolvedArgsSchemaTransformed =
    toolRunQueryExpressionResolvedArgsSchema.pipe(
        runQueryResolvedInternalSchema as z.ZodType<
            z.output<typeof runQueryResolvedInternalSchema>,
            z.output<typeof toolRunQueryExpressionResolvedArgsSchema>
        >,
    );

export type ToolRunQueryExpressionResolvedArgsTransformed = z.infer<
    typeof toolRunQueryExpressionResolvedArgsSchemaTransformed
>;
