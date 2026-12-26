// @ts-nocheck
import { type DbtRawModelNode, type SupportedDbtAdapter } from '../types/dbt';
import { CompileError } from '../types/errors';
import {
    InlineErrorType,
    type CompiledExploreJoin,
    type CompiledTable,
    type Explore,
    type ExploreJoin,
    type InlineError,
    type Table,
} from '../types/explore';
import {
    DimensionType,
    friendlyName,
    isCompiledDimension,
    isCustomBinDimension,
    isNonAggregateMetric,
    isPostCalculationMetric,
    MetricType,
    type CompiledCustomDimension,
    type CompiledCustomSqlDimension,
    type CompiledDimension,
    type CompiledMetric,
    type CompiledMetricRelativeDateFilter,
    type CompiledMetricTimestampFilter,
    type CustomDimension,
    type CustomSqlDimension,
    type Dimension,
    type FieldCompilationError,
    type Metric,
} from '../types/field';
import {
    isRelativeDateFilterOperator,
    type ModelRequiredFilterRule,
} from '../types/filter';
import { type LightdashProjectConfig } from '../types/lightdashProjectConfig';
import {
    isMetricsExplorerCompatibleDimension,
    METRICS_EXPLORER_FILTER_OPERATORS,
} from '../types/metricsExplorer';
import { type PreAggregateDef } from '../types/preAggregate';
import {
    dateGranularityToTimeFrameMap,
    type DateGranularity,
} from '../types/timeFrames';
import { type WarehouseSqlBuilder } from '../types/warehouse';
import { getItemId } from '../utils/item';
import { timeFrameConfigs } from '../utils/timeFrames';
import {
    expandFieldsWithSets,
    expandFieldsWithSetsLenient,
} from './fieldSetExpander';
import { renderFilterRuleSqlFromField } from './filtersCompiler';
import {
    getCategoriesFromResource,
    getSpotlightConfigurationForResource,
} from './lightdashProjectConfig';
import {
    getAvailableParameterNames,
    getAvailableParametersFromTables,
    getParameterReferences,
    validateParameterConfiguration,
    validateParameterNames,
    validateParameterReferences,
} from './parameters';
import {
    getReferencedDimensionCaseInsensitive,
    getReferencedTable,
} from './referenceLookup';



export const lightdashVariablePattern =
    /\$\{((?!(lightdash|ld)\.)[a-zA-Z0-9_.-]+)\}/g;

const lightdashTableColumnReferenceSearchPattern = /\$\{TABLE\}\.(\w+)/g;

type Reference = {
    refTable: string;
    refName: string;
};










const uniqByFilterId = <T extends { id: string }>(filters: T[]): T[] =>
    filters.filter(
        (filter, index) =>
            filters.findIndex((other) => other.id === filter.id) === index,
    );

const SQL_AGGREGATION_FUNCTIONS_PATTERN =
    /\b(sum|count_if|countif|count|avg|average|max_by|min_by|min|max|median|stddev|stddev_pop|stddev_samp|variance|var_pop|var_samp|percentile|percentile_cont|percentile_disc|count_distinct|approx_count_distinct|any_value|array_agg|string_agg|group_concat|listagg|corr|covar_pop|covar_samp|mode|approx_percentile)\s*\(/i;












export const sqlContainsAggregation = (
    sql: string | undefined | null,
): boolean => {
    if (!sql) return false;
    return SQL_AGGREGATION_FUNCTIONS_PATTERN.test(sql);
};










export const sqlAggregationWrapsReferences = (
    sql: string,
    refNames: string[],
): boolean => {
    if (!sql || refNames.length === 0) return false;


    const aggPattern = new RegExp(
        SQL_AGGREGATION_FUNCTIONS_PATTERN.source,
        'gi',
    );


    const aggRanges: Array<{ start: number; end: number }> = [];
    let match: RegExpExecArray | null;
    // eslint-disable-next-line no-cond-assign
    while ((match = aggPattern.exec(sql)) !== null) {
        const openParenPos = sql.indexOf('(', match.index + match[1].length);
        if (openParenPos !== -1) {

            let depth = 1;
            let pos = openParenPos + 1;
            while (pos < sql.length && depth > 0) {
                if (sql[pos] === '(') depth += 1;
                else if (sql[pos] === ')') depth -= 1;
                pos += 1;
            }
            if (depth === 0) {
                aggRanges.push({ start: openParenPos, end: pos - 1 });
            }
        }
    }

    if (aggRanges.length === 0) return false;


    return refNames.some((refName) => {
        const refPattern = new RegExp(
            `\\$\\{${refName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}`,
            'g',
        );
        let refMatch: RegExpExecArray | null;
        // eslint-disable-next-line no-cond-assign
        while ((refMatch = refPattern.exec(sql)) !== null) {
            const refPos = refMatch.index;
            if (
                aggRanges.some(
                    (range) => refPos > range.start && refPos < range.end,
                )
            ) {
                return true;
            }
        }
        return false;
    });
};

type FieldContext = {
    fieldType:
        | 'metric'
        | 'dimension'
        | 'custom_dimension'
        | 'join'
        | 'sql_where';
    fieldName: string;
};
export const getParsedReference = (
    ref: string,
    currentTable: string,
): Reference => {



    const [head, ...rest] = ref.split('.');
    if (rest.length === 0) {
        return { refTable: currentTable, refName: head };
    }
    return { refTable: head, refName: rest.join('.') };
};







const validateSpotlightDefaults = (
    metric: Metric,
    tables: Record<string, Table>,
): void => {
    const { spotlight } = metric;
    if (!spotlight) return;



    const resolveDimension = (ref: string): Dimension | undefined => {
        const { refTable, refName } = getParsedReference(ref, metric.table);
        return getReferencedDimensionCaseInsensitive(refTable, refName, tables);
    };



    const isInAllowlist = (allowlist: string[], ref: string): boolean => {
        const { refName } = getParsedReference(ref, metric.table);
        return allowlist.includes(ref) || allowlist.includes(refName);
    };

    if (spotlight.defaultSegment !== undefined) {
        const ref = spotlight.defaultSegment;
        if (spotlight.segmentBy && !isInAllowlist(spotlight.segmentBy, ref)) {
            throw new CompileError(
                `Metric "${metric.name}": default_segment '${ref}' must be one of segment_by: [${spotlight.segmentBy.join(
                    ', ',
                )}]`,
            );
        }
        const dimension = resolveDimension(ref);
        const isSegmentable =
            dimension !== undefined &&
            isMetricsExplorerCompatibleDimension(dimension);
        if (!isSegmentable) {
            throw new CompileError(
                `Metric "${metric.name}": default_segment '${ref}' must reference an existing dimension that is segmentable (string or boolean)`,
            );
        }
    }

    if (spotlight.defaultFilter !== undefined) {
        const { fieldRef } = spotlight.defaultFilter.target;
        if (
            spotlight.filterBy &&
            !isInAllowlist(spotlight.filterBy, fieldRef)
        ) {
            throw new CompileError(
                `Metric "${metric.name}": default_filter dimension '${fieldRef}' must be one of filter_by: [${spotlight.filterBy.join(
                    ', ',
                )}]`,
            );
        }
        if (resolveDimension(fieldRef) === undefined) {
            throw new CompileError(
                `Metric "${metric.name}": default_filter references an unknown dimension '${fieldRef}'`,
            );
        }
        if (
            !METRICS_EXPLORER_FILTER_OPERATORS.includes(
                spotlight.defaultFilter.operator,
            )
        ) {
            throw new CompileError(
                `Metric "${metric.name}": default_filter uses operator '${spotlight.defaultFilter.operator}' which is not supported in the Metrics Explorer (use 'is' or 'is not')`,
            );
        }
    }
};

const getDimensionFromRequiredFilter = ({
    requiredFilter,
    baseTable,
    tables,
}: {
    requiredFilter: ModelRequiredFilterRule;
    baseTable: string;
    tables: Record<string, Table>;
}): Dimension | undefined => {
    const { refTable, refName } = getParsedReference(
        requiredFilter.target.fieldRef,
        baseTable,
    );
    return getReferencedDimensionCaseInsensitive(refTable, refName, tables);
};

const getHiddenRequiredFilterRefs = ({
    requiredFilters,
    baseTable,
    tables,
}: {
    requiredFilters: ModelRequiredFilterRule[] | undefined;
    baseTable: string;
    tables: Record<string, Table>;
}): string[] => {
    if (!requiredFilters || requiredFilters.length === 0) {
        return [];
    }

    return requiredFilters
        .filter((requiredFilter) => {
            const dimension = getDimensionFromRequiredFilter({
                requiredFilter,
                baseTable,
                tables,
            });
            return dimension?.hidden === true;
        })
        .map((requiredFilter) => requiredFilter.target.fieldRef);
};

export const getAllReferences = (raw: string): string[] =>
    (raw.match(lightdashVariablePattern) || []).map(
        (value) => value.slice(2, value.length - 1),
    );

export const getTableColumnReferences = (raw: string): string[] =>
    Array.from(
        new Set(
            [
                ...raw.matchAll(lightdashTableColumnReferenceSearchPattern),
            ].flatMap((match) => (match[1] === undefined ? [] : [match[1]])),
        ),
    );

export const parseAllReferences = (
    raw: string,
    currentTable: string,
): Reference[] =>
    getAllReferences(raw).map((ref) => getParsedReference(ref, currentTable));

export type UncompiledExplore = {
    name: string;
    label: string;
    tags: string[];
    baseTable: string;

    groupLabel?: string;
    groups?: string[];
    joinedTables: ExploreJoin[];
    tables: Record<string, Table>;
    targetDatabase: SupportedDbtAdapter;
    sqlWhere?: string;
    warehouse?: string;
    ymlPath?: string;
    sqlPath?: string;
    joinAliases?: Record<string, Record<string, string>>;
    spotlightConfig?: LightdashProjectConfig['spotlight'];
    aiHint?: string | string[];
    customMeta?: Explore['customMeta'];
    meta: DbtRawModelNode['meta'];
    databricksCompute?: string;
    projectParameters?: LightdashProjectConfig['parameters'];
    preAggregates?: PreAggregateDef[];
    caseSensitive?: boolean;
    projectDefaults?: LightdashProjectConfig['defaults'];
};




export type ExploreCompilerOptions = {





    allowPartialCompilation?: boolean;
};

export const showUnderlyingValuesWarning = (
    context: string,
    problem: string,
): InlineError => ({
    type: InlineErrorType.SHOW_UNDERLYING_VALUES_ERROR,
    message: `${context}: ${problem} The reference will be ignored.`,
});

export class ExploreCompiler {
    private readonly warehouseClient: WarehouseSqlBuilder;

    private readonly options: ExploreCompilerOptions;

    constructor(
        warehouseClient: WarehouseSqlBuilder,
        options: ExploreCompilerOptions = {},
    ) {
        this.warehouseClient = warehouseClient;
        this.options = options;
    }

    compileExplore({
        name,
        label,
        tags,
        baseTable,
        joinedTables,
        tables,
        targetDatabase,
        groupLabel,
        groups,
        warehouse,
        ymlPath,
        sqlPath,
        spotlightConfig,
        meta,
        databricksCompute,
        aiHint,
        customMeta,
        projectParameters,
        preAggregates,
        caseSensitive,
        projectDefaults,
    }: UncompiledExplore): Explore {

        if (!tables[baseTable]) {
            throw new CompileError(
                `Failed to compile explore "${name}". Tried to find base table but cannot find table with name "${baseTable}"`,
                {},
            );
        }

        const hiddenRequiredFilterRefs = getHiddenRequiredFilterRefs({
            requiredFilters: tables[baseTable].requiredFilters,
            baseTable,
            tables,
        });

        if (hiddenRequiredFilterRefs.length > 0) {
            throw new CompileError(
                `Failed to compile explore "${name}". Hidden fields can't be used in default_filters or required_filters: ${hiddenRequiredFilterRefs.join(
                    ', ',
                )}.`,
                {},
            );
        }


        const exploreWarnings: InlineError[] = [];


        if (tables[baseTable].warnings) {
            exploreWarnings.push(...(tables[baseTable].warnings ?? []));
        }


        const validJoinedTables = this.options.allowPartialCompilation
            ? joinedTables.filter((join) => {
                  if (tables[join.table] === undefined) {
                      exploreWarnings.push({
                          type: InlineErrorType.MISSING_TABLE,
                          message: `Join "${join.alias || join.table}" to table "${join.table}" was skipped because the model is not available in this Lightdash project. Check that the model exists, is included by the project's tags/selector, and compiles successfully, then refresh the project.`,
                      });
                      return false;
                  }
                  return true;
              })
            : joinedTables;


        if (!this.options.allowPartialCompilation) {
            joinedTables.forEach((join) => {
                if (!tables[join.table]) {
                    throw new CompileError(
                        `Failed to compile explore "${name}". Tried to join table "${join.table}" to "${baseTable}" but cannot find table with name "${join.table}"`,
                        {},
                    );
                }
            });
        }

        const aliases = [
            baseTable,
            ...validJoinedTables.map((join) => join.alias || join.table),
        ];
        if (aliases.length !== new Set(aliases).size) {
            throw new CompileError(
                `Failed to compile explore "${name}". Cannot join to the same table multiple times table in an explore. Use an 'alias'`,
                {},
            );
        }

        const {
            isInvalid: hasInvalidParameterNames,
            invalidParameters,
            reservedParameters,
        } = validateParameterNames(meta.parameters);

        if (hasInvalidParameterNames) {
            throw new CompileError(
                `Failed to compile explore "${name}". Invalid parameter names: ${invalidParameters.join(
                    ', ',
                )}.`,
                { invalidParameters },
            );
        }



        if (reservedParameters.length > 0) {
            exploreWarnings.push({
                type: InlineErrorType.INVALID_PARAMETER,
                message: `Parameter${
                    reservedParameters.length > 1 ? 's' : ''
                } ${reservedParameters.join(', ')} ${
                    reservedParameters.length > 1 ? 'override' : 'overrides'
                } a reserved system variable and will take priority over it.`,
            });
        }

        const { isValid, error: paramConfigError } =
            validateParameterConfiguration(meta.parameters);

        if (!isValid) {
            exploreWarnings.push({
                type: InlineErrorType.INVALID_PARAMETER,
                message: `Invalid parameter configuration: ${paramConfigError}`,
            });
        }

        const includedTables: Record<string, Table> = {
            [baseTable]: tables[baseTable],
        };
        validJoinedTables.forEach((join) => {
            const joinTableName = join.alias || tables[join.table].name;
            const joinTableLabel =
                join.label ||
                (join.alias && friendlyName(join.alias)) ||
                tables[join.table].label;
            const joinDescription =
                join.description !== undefined
                    ? join.description
                    : tables[join.table].description;


            let expandedFields: string[] | undefined;
            if (join.fields) {
                expandedFields = expandFieldsWithSets(
                    join.fields,
                    tables[join.table],
                );
            }

            const requiredDimensionsForJoin = parseAllReferences(
                join.sqlOn,
                join.table,
            ).reduce<string[]>((acc, reference) => {
                if (reference.refTable === joinTableName) {
                    acc.push(reference.refName);
                }
                return acc;
            }, []);

            const tableDimensions = tables[join.table].dimensions;
            includedTables[join.alias || join.table] = {
                ...tables[join.table],
                originalName:
                    tables[join.table].originalName ?? tables[join.table].name,
                ...(tables[join.table].originalName !== undefined ||
                tables[join.table].canonicalName !== undefined
                    ? {
                          canonicalName:
                              tables[join.table].canonicalName ??
                              tables[join.table].name,
                      }
                    : {}),
                name: joinTableName,
                label: joinTableLabel,
                ...(joinDescription !== undefined && {
                    description: joinDescription,
                }),
                hidden: join.hidden,
                dimensions: Object.keys(tableDimensions).reduce<
                    Record<string, Dimension>
                >((acc, dimensionKey) => {
                    const dimension = tableDimensions[dimensionKey];
                    const isRequired =
                        requiredDimensionsForJoin.includes(dimensionKey);

                    const isTimeIntervalBaseDimensionVisible =
                        (dimension.timeInterval ||
                            dimension.customTimeInterval) &&
                        dimension.timeIntervalBaseDimensionName &&
                        expandedFields
                            ? expandedFields.includes(
                                  dimension.timeIntervalBaseDimensionName,
                              )
                            : false;

                    const isVisible =
                        expandedFields === undefined ||
                        expandedFields.includes(dimensionKey) ||
                        (dimension.group !== undefined &&
                            expandedFields.includes(dimension.group)) ||
                        isTimeIntervalBaseDimensionVisible;

                    if (isRequired || isVisible) {
                        acc[dimensionKey] = {
                            ...dimension,
                            hidden:
                                join.hidden || dimension.hidden || !isVisible,
                            table: joinTableName,
                            tableLabel: joinTableLabel,
                        };
                    }
                    return acc;
                }, {}),
                metrics: Object.fromEntries(
                    Object.keys(tables[join.table].metrics)
                        .filter(
                            (d) =>
                                expandedFields === undefined ||
                                expandedFields.includes(d),
                        )
                        .map((metricKey): [string, Metric] => {
                            const metric =
                                tables[join.table].metrics[metricKey];
                            return [
                                metricKey,
                                {
                                    ...metric,
                                    hidden: !!join.hidden || metric.hidden,
                                    table: joinTableName,
                                    tableLabel: joinTableLabel,
                                },
                            ];
                        }),
                ),
            };
        });


        const exploreAvailableParameters = getAvailableParametersFromTables(
            Object.values(includedTables),
        );



        const availableParametersNames = getAvailableParameterNames(
            projectParameters,
            exploreAvailableParameters,
        );



        const joinResults: Array<{
            join: ExploreJoin;
            compiled: CompiledExploreJoin | null;
            tableName: string;
        }> = validJoinedTables.map((j) => {
            const tableName = j.alias || j.table;
            if (this.options.allowPartialCompilation) {
                try {
                    const references = parseAllReferences(j.sqlOn, tableName);
                    const missingJoin = joinedTables.find(
                        (join) =>
                            !tables[join.table] &&
                            references.some(
                                ({ refTable }) =>
                                    refTable === (join.alias || join.table),
                            ),
                    );
                    if (missingJoin) {
                        throw new CompileError(
                            `Join "${tableName}" was skipped because it depends on skipped join "${missingJoin.alias || missingJoin.table}" (table "${missingJoin.table}"). Resolve the missing-table warning for that join, then refresh the project.`,
                        );
                    }
                    return {
                        join: j,
                        compiled: this.compileJoin(
                            j,
                            includedTables,
                            availableParametersNames,
                        ),
                        tableName,
                    };
                } catch (e) {

                    const errorMessage =
                        e instanceof Error
                            ? e.message
                            : `Failed to compile join to "${j.table}"`;
                    exploreWarnings.push({
                        type: InlineErrorType.SKIPPED_JOIN,
                        message: errorMessage,
                    });
                    return { join: j, compiled: null, tableName };
                }
            }
            return {
                join: j,
                compiled: this.compileJoin(
                    j,
                    includedTables,
                    availableParametersNames,
                ),
                tableName,
            };
        });


        const compiledJoins: CompiledExploreJoin[] = joinResults
            .filter((r) => r.compiled !== null)
            .map((r) => r.compiled!);


        const successfulTableNames = new Set([
            baseTable,
            ...joinResults
                .filter((r) => r.compiled !== null)
                .map((r) => r.tableName),
        ]);

        const tableResults = aliases
            .filter((tableName) => successfulTableNames.has(tableName))
            .map((tableName) => ({
                tableName,
                ...this.compileTable(
                    includedTables[tableName],
                    includedTables,
                    availableParametersNames,
                    tables,
                ),
            }));
        exploreWarnings.push(
            ...tableResults.flatMap(({ warnings }) => warnings),
        );
        const compiledTables: Record<string, CompiledTable> =
            Object.fromEntries(
                tableResults.map(({ tableName, table }) => [tableName, table]),
            );


        if (this.options.allowPartialCompilation) {
            Object.entries(compiledTables).forEach(([, table]) => {
                Object.entries(table.dimensions).forEach(([, dimension]) => {
                    if (dimension.compilationError) {
                        exploreWarnings.push({
                            type: InlineErrorType.FIELD_ERROR,
                            message: dimension.compilationError.message,
                        });
                    }
                });
                Object.entries(table.metrics).forEach(([, metric]) => {
                    if (metric.compilationError) {
                        exploreWarnings.push({
                            type: InlineErrorType.FIELD_ERROR,
                            message: metric.compilationError.message,
                        });
                    }
                });
            });
        }

        const spotlightVisibility =
            meta.spotlight?.visibility ?? spotlightConfig?.default_visibility;

        const spotlightCategories = getCategoriesFromResource(
            'explore',
            name,
            spotlightConfig,
            meta.spotlight?.categories,
        );

        return {
            name,
            label,
            tags,
            baseTable,
            joinedTables: compiledJoins,
            tables: compiledTables,
            targetDatabase,
            groupLabel,
            ...(groups && groups.length > 0 ? { groups } : {}),
            warehouse,
            ymlPath,
            sqlPath,
            databricksCompute,

            ...(caseSensitive !== undefined ||
            projectDefaults?.case_sensitive !== undefined
                ? {
                      caseSensitive:
                          caseSensitive ?? projectDefaults?.case_sensitive,
                  }
                : {}),
            ...(aiHint ? { aiHint } : {}),
            ...(customMeta && Object.keys(customMeta).length > 0
                ? { customMeta }
                : {}),
            ...getSpotlightConfigurationForResource({
                visibility: spotlightVisibility,
                categories: spotlightCategories,
                owner: meta.spotlight?.owner ?? meta.owner,
            }),
            ...(meta.parameters && Object.keys(meta.parameters).length > 0
                ? { parameters: meta.parameters }
                : {}),
            ...(preAggregates && preAggregates.length > 0
                ? { preAggregates }
                : {}),
            ...(exploreWarnings.length > 0
                ? { warnings: exploreWarnings }
                : {}),
        };
    }





    private static createDimensionWithError(
        dimension: Dimension,
        error: FieldCompilationError,
    ): CompiledDimension {
        return {
            ...dimension,
            compiledSql: 'NULL',
            tablesReferences: undefined,
            compilationError: error,
        };
    }





    private static createMetricWithError(
        metric: Metric,
        error: FieldCompilationError,
    ): CompiledMetric {
        return {
            ...metric,
            compiledSql: 'NULL',
            tablesReferences: undefined,
            compilationError: error,
        };
    }

    compileTable(
        table: Table,
        tables: Record<string, Table>,
        availableParameters: string[],
        allTables: Record<string, Table>,
    ): { table: CompiledTable; warnings: InlineError[] } {
        const dimensions: Record<string, CompiledDimension> = {};
        Object.keys(table.dimensions).forEach((dimensionKey) => {
            const dimension = table.dimensions[dimensionKey];
            if (this.options.allowPartialCompilation) {
                try {
                    dimensions[dimensionKey] = this.compileDimension(
                        dimension,
                        tables,
                        availableParameters,
                    );
                } catch (e) {
                    const baseMessage =
                        e instanceof Error
                            ? e.message
                            : 'unknown compile error';
                    const errorMessage = `Dimension "${dimensionKey}" failed to compile: ${baseMessage}`;
                    dimensions[dimensionKey] =
                        ExploreCompiler.createDimensionWithError(dimension, {
                            message: errorMessage,
                        });
                }
                return;
            }
            dimensions[dimensionKey] = this.compileDimension(
                dimension,
                tables,
                availableParameters,
            );
        });

        const metricResults = Object.entries(table.metrics).map(
            ([metricKey, metric]) => {
                const { showUnderlyingValues, warnings } =
                    ExploreCompiler.compileShowUnderlyingValues(
                        metric,
                        tables,
                        allTables,
                    );
                const metricToCompile =
                    showUnderlyingValues === undefined
                        ? metric
                        : { ...metric, showUnderlyingValues };
                try {
                    return {
                        metricKey,
                        compiledMetric: this.compileMetric(
                            metricToCompile,
                            tables,
                            availableParameters,
                        ),
                        warnings,
                    };
                } catch (e) {
                    if (!this.options.allowPartialCompilation) {
                        throw e;
                    }
                    const baseMessage =
                        e instanceof Error
                            ? e.message
                            : 'unknown compile error';
                    const errorMessage = `Metric "${metricKey}" failed to compile: ${baseMessage}`;
                    return {
                        metricKey,
                        compiledMetric: ExploreCompiler.createMetricWithError(
                            metric,
                            { message: errorMessage },
                        ),
                        warnings,
                    };
                }
            },
        );
        const metrics: Record<string, CompiledMetric> = Object.fromEntries(
            metricResults.map(({ metricKey, compiledMetric }) => [
                metricKey,
                compiledMetric,
            ]),
        );

        const compiledSqlWhere = table.sqlWhere?.replace(
            lightdashVariablePattern,
            (_, p1) => {
                const compiledReference = this.compileDimensionReference(
                    p1,
                    tables,
                    table.name,
                    { fieldType: 'sql_where', fieldName: table.name },
                );

                return compiledReference.sql;
            },
        );


        const parameterReferences = compiledSqlWhere
            ? getParameterReferences(compiledSqlWhere)
            : [];

        validateParameterReferences(
            table.name,
            parameterReferences,
            availableParameters,
        );

        return {
            table: {
                ...table,
                uncompiledSqlWhere: table.sqlWhere,
                sqlWhere: compiledSqlWhere,
                dimensions,
                metrics,
                ...(parameterReferences.length > 0
                    ? { parameterReferences }
                    : {}),
                ...(table.parameters && Object.keys(table.parameters).length > 0
                    ? { parameters: table.parameters }
                    : {}),
            },
            warnings: metricResults.flatMap(({ warnings }) => warnings),
        };
    }



    private static compileShowUnderlyingValues(
        metric: Metric,
        tables: Record<string, Table>,
        allTables: Record<string, Table>,
    ): {
        showUnderlyingValues: string[] | undefined;
        warnings: InlineError[];
    } {
        if (!Array.isArray(metric.showUnderlyingValues)) {
            return { showUnderlyingValues: undefined, warnings: [] };
        }

        const currentTable = tables[metric.table];
        if (!currentTable) {
            return {
                showUnderlyingValues: metric.showUnderlyingValues,
                warnings: [],
            };
        }

        const warnings: InlineError[] = [];
        const warn = (problem: string) =>
            warnings.push(
                showUnderlyingValuesWarning(
                    `"show_underlying_values" for metric "${metric.name}"`,
                    problem,
                ),
            );

        const { fields: expandedValues, setExpansionErrors } =
            expandFieldsWithSetsLenient(
                metric.showUnderlyingValues,
                currentTable,
            );
        setExpansionErrors.forEach(warn);

        const showUnderlyingValues = expandedValues.filter((fieldRef) => {
            try {
                const { refTable, refName } = getParsedReference(
                    fieldRef,
                    metric.table,
                );
                const referencedTable = getReferencedTable(refTable, tables);
                if (!referencedTable) {







                    if (!getReferencedTable(refTable, allTables)) {
                        warn(
                            `Unknown table "${refTable}" referenced by "${fieldRef}".`,
                        );
                    }
                    return false;
                }
                const isValidReference = !!(
                    referencedTable.dimensions[refName] ||
                    referencedTable.metrics[refName]
                );
                if (!isValidReference) {
                    warn(`Unknown field "${fieldRef}" in table "${refTable}".`);
                }
                return isValidReference;
            } catch {
                warn(`Invalid reference "${fieldRef}".`);
                return false;
            }
        });

        return { showUnderlyingValues, warnings };
    }

    compileMetric(
        metric: Metric,
        tables: Record<string, Table>,
        availableParameters: string[],
    ): CompiledMetric {
        const compiledMetric = this.compileMetricSql(
            metric,
            tables,
            availableParameters,
        );

        const tablesRequiredAttributes = Array.from(
            compiledMetric.tablesReferences,
        ).reduce<Record<string, Record<string, string | string[]>>>(
            (acc, tableReference) => {
                const table = tables[tableReference] as Table | undefined;
                if (table?.requiredAttributes) {
                    acc[tableReference] = table.requiredAttributes;
                }
                return acc;
            },
            {},
        );
        const tablesAnyAttributes = Array.from(
            compiledMetric.tablesReferences,
        ).reduce<Record<string, Record<string, string | string[]>>>(
            (acc, tableReference) => {
                const table = tables[tableReference] as Table | undefined;
                if (table?.anyAttributes) {
                    acc[tableReference] = table.anyAttributes;
                }
                return acc;
            },
            {},
        );

        const compiledSql = compiledMetric.sql;


        const parameterReferences = getParameterReferences(
            compiledSql,
            typeof metric.format === 'string' ? metric.format : undefined,
        );

        validateParameterReferences(
            metric.table,
            parameterReferences,
            availableParameters,
        );

        validateSpotlightDefaults(metric, tables);

        return {
            ...metric,
            compiledSql,
            showUnderlyingValues: metric.showUnderlyingValues,
            tablesReferences: Array.from(compiledMetric.tablesReferences),
            ...(Object.keys(tablesRequiredAttributes).length
                ? { tablesRequiredAttributes }
                : {}),
            ...(Object.keys(tablesAnyAttributes).length
                ? { tablesAnyAttributes }
                : {}),
            ...(parameterReferences.length > 0 ? { parameterReferences } : {}),
            ...(compiledMetric.valueSql !== undefined
                ? { compiledValueSql: compiledMetric.valueSql }
                : {}),
            ...(compiledMetric.compiledDistinctKeys
                ? { compiledDistinctKeys: compiledMetric.compiledDistinctKeys }
                : {}),
            ...(compiledMetric.compiledRelativeDateFilters
                ? {
                      compiledRelativeDateFilters:
                          compiledMetric.compiledRelativeDateFilters,
                  }
                : {}),
            ...(compiledMetric.compiledTimestampFilters
                ? {
                      compiledTimestampFilters:
                          compiledMetric.compiledTimestampFilters,
                  }
                : {}),
        };
    }

    compileMetricSql(
        metric: Metric,
        tables: Record<string, Table>,
        availableParameters: string[],
    ): {
        sql: string;
        tablesReferences: Set<string>;
        valueSql?: string;
        compiledDistinctKeys?: string[];
        compiledRelativeDateFilters?: CompiledMetricRelativeDateFilter[];
        compiledTimestampFilters?: CompiledMetricTimestampFilter[];
    } {

        if (!tables[metric.table]) {
            throw new CompileError(
                `Metric "${metric.name}" references a table "${metric.table}" which matches no model`,
                {},
            );
        }
        const currentRef = `${metric.table}.${metric.name}`;
        const currentShortRef = metric.name;
        let tablesReferences = new Set([metric.table]);
        let relativeDateFilters: CompiledMetricRelativeDateFilter[] | undefined;
        let timestampFilters: CompiledMetricTimestampFilter[] | undefined;



        const referencedRelativeDateFilters: CompiledMetricRelativeDateFilter[] =
            [];
        const referencedTimestampFilters: CompiledMetricTimestampFilter[] = [];
        if (metric.sql === undefined || metric.sql === null) {
            throw new CompileError(
                `Metric "${metric.name}" in table "${metric.table}" is missing a sql definition`,
                {},
            );
        }
        let renderedSql = metric.sql.replace(
            lightdashVariablePattern,
            (_, p1) => {
                if ([currentShortRef, currentRef].includes(p1)) {
                    throw new CompileError(
                        `Metric "${metric.name}" in table "${metric.table}" has a sql string referencing itself: "${metric.sql}"`,
                        {},
                    );
                }

                const fieldContext = {
                    fieldType: 'metric' as const,
                    fieldName: metric.name,
                };








                const isNonAggregate = isNonAggregateMetric(metric);
                const isPostCalc = isPostCalculationMetric(metric);
                const hasAggregationInSql =
                    isNonAggregate && sqlContainsAggregation(metric.sql);


                const { refTable, refName } = getParsedReference(
                    p1,
                    metric.table,
                );
                const referencedTable = getReferencedTable(refTable, tables);
                const isDimensionRef =
                    referencedTable?.dimensions[refName] !== undefined;
                const isMetricRef =
                    referencedTable?.metrics[refName] !== undefined;

                let compiledReference: {
                    sql: string;
                    tablesReferences: Set<string>;
                    compiledRelativeDateFilters?: CompiledMetricRelativeDateFilter[];
                    compiledTimestampFilters?: CompiledMetricTimestampFilter[];
                };

                if (isPostCalc) {

                    compiledReference = this.compileMetricReference(
                        p1,
                        tables,
                        metric.table,
                        availableParameters,
                        fieldContext,
                    );
                } else if (isNonAggregate && !hasAggregationInSql) {

                    compiledReference = this.compileMetricReference(
                        p1,
                        tables,
                        metric.table,
                        availableParameters,
                        fieldContext,
                    );
                } else if (hasAggregationInSql) {



                    if (p1 === 'TABLE') {
                        compiledReference = this.compileDimensionReference(
                            p1,
                            tables,
                            metric.table,
                            fieldContext,
                        );
                    } else if (isDimensionRef) {
                        compiledReference = this.compileDimensionReference(
                            p1,
                            tables,
                            metric.table,
                            fieldContext,
                        );
                    } else if (isMetricRef) {
                        compiledReference = this.compileMetricReference(
                            p1,
                            tables,
                            metric.table,
                            availableParameters,
                            fieldContext,
                        );
                    } else {
                        throw new CompileError(
                            `Metric "${metric.name}" references "${p1}" which is neither a dimension nor a metric`,
                            {},
                        );
                    }
                } else {

                    compiledReference = this.compileDimensionReference(
                        p1,
                        tables,
                        metric.table,
                        fieldContext,
                    );
                }
                tablesReferences = new Set([
                    ...tablesReferences,
                    ...compiledReference.tablesReferences,
                ]);
                referencedRelativeDateFilters.push(
                    ...(compiledReference.compiledRelativeDateFilters ?? []),
                );
                referencedTimestampFilters.push(
                    ...(compiledReference.compiledTimestampFilters ?? []),
                );
                return compiledReference.sql;
            },
        );
        if (metric.filters !== undefined && metric.filters.length > 0) {
            if (
                isNonAggregateMetric(metric) ||
                isPostCalculationMetric(metric)
            ) {
                throw new CompileError(
                    `Error: ${metric.name} - metric filters cannot be used with non-aggregate or post-calculation metrics`,
                );
            }

            const compiledRelativeDateFilters: CompiledMetricRelativeDateFilter[] =
                [];
            const compiledTimestampFilters: CompiledMetricTimestampFilter[] =
                [];
            const conditions = metric.filters.map((filter) => {
                const fieldRef =
                    // @ts-expect-error
                    filter.target.fieldRef || filter.target.fieldId;
                const { refTable, refName } = getParsedReference(
                    fieldRef,
                    metric.table,
                );

                const table = getReferencedTable(refTable, tables);

                if (!table) {
                    throw new CompileError(
                        `Filter for metric "${metric.name}" has a reference to an unknown table`,
                    );
                }

                const dimensionField = getReferencedDimensionCaseInsensitive(
                    refTable,
                    refName,
                    tables,
                );

                if (!dimensionField) {
                    throw new CompileError(
                        `Filter for metric "${metric.name}" has a reference to an unknown dimension: ${fieldRef}`,
                    );
                }
                const compiledDimension = this.compileDimension(
                    dimensionField,
                    tables,
                    availableParameters,
                );
                if (compiledDimension.tablesReferences) {
                    tablesReferences = new Set([
                        ...tablesReferences,
                        ...compiledDimension.tablesReferences,
                    ]);
                }
                const conditionSql = renderFilterRuleSqlFromField(
                    filter,
                    compiledDimension,
                    this.warehouseClient.getFieldQuoteChar(),
                    this.warehouseClient.getStringQuoteChar(),
                    this.warehouseClient.escapeString.bind(
                        this.warehouseClient,
                    ),
                    this.warehouseClient.getStartOfWeek(),
                    this.warehouseClient.getAdapterType(),
                );




                if (isRelativeDateFilterOperator(filter.operator)) {
                    compiledRelativeDateFilters.push({
                        id: filter.id,
                        fieldId: getItemId(compiledDimension),
                        compiledSql: conditionSql,
                    });
                } else if (
                    compiledDimension.type === DimensionType.TIMESTAMP &&
                    filter.values !== undefined &&
                    filter.values.length > 0
                ) {



                    compiledTimestampFilters.push({
                        id: filter.id,
                        fieldId: getItemId(compiledDimension),
                        compiledSql: conditionSql,
                    });
                }
                return conditionSql;
            });
            renderedSql = `CASE WHEN (${conditions.join(
                ' AND ',
            )}) THEN (${renderedSql}) ELSE NULL END`;

            if (compiledRelativeDateFilters.length > 0) {
                relativeDateFilters = compiledRelativeDateFilters;
            }
            if (compiledTimestampFilters.length > 0) {
                timestampFilters = compiledTimestampFilters;
            }
        }
        if (referencedRelativeDateFilters.length > 0) {
            relativeDateFilters = uniqByFilterId([
                ...(relativeDateFilters ?? []),
                ...referencedRelativeDateFilters,
            ]);
        }
        if (referencedTimestampFilters.length > 0) {
            timestampFilters = uniqByFilterId([
                ...(timestampFilters ?? []),
                ...referencedTimestampFilters,
            ]);
        }
        if (
            metric.type === MetricType.SUM_DISTINCT ||
            metric.type === MetricType.AVERAGE_DISTINCT
        ) {
            if (!metric.distinctKeys || metric.distinctKeys.length === 0) {
                throw new CompileError(
                    `Metric "${metric.name}" of type "${metric.type}" requires a "distinct_keys" property`,
                    {},
                );
            }
            const compiledKeys = metric.distinctKeys.map((keyRef) => {
                const compiled = this.compileDimensionReference(
                    keyRef,
                    tables,
                    metric.table,
                    { fieldType: 'metric', fieldName: metric.name },
                );
                tablesReferences = new Set([
                    ...tablesReferences,
                    ...compiled.tablesReferences,
                ]);
                return compiled.sql;
            });

            const fallbackAgg =
                metric.type === MetricType.AVERAGE_DISTINCT ? 'AVG' : 'SUM';
            return {
                sql: `${fallbackAgg}(${renderedSql})`,
                tablesReferences,
                valueSql: renderedSql,
                compiledDistinctKeys: compiledKeys,
                compiledRelativeDateFilters: relativeDateFilters,
                compiledTimestampFilters: timestampFilters,
            };
        }

        const compiledSql = this.warehouseClient.getMetricSql(
            renderedSql,
            metric,
        );

        return {
            sql: compiledSql,
            tablesReferences,
            valueSql: renderedSql,
            compiledRelativeDateFilters: relativeDateFilters,
            compiledTimestampFilters: timestampFilters,
        };
    }

    compileDimension(
        dimension: Dimension,
        tables: Record<string, Table>,
        availableParameters: string[],
    ): CompiledDimension {
        const compiledDimension = this.compileDimensionSql(dimension, tables);
        const tablesRequiredAttributes = Array.from(
            compiledDimension.tablesReferences,
        ).reduce<Record<string, Record<string, string | string[]>>>(
            (acc, tableReference) => {
                const table = tables[tableReference] as Table | undefined;
                if (table?.requiredAttributes) {
                    acc[tableReference] = table.requiredAttributes;
                }
                return acc;
            },
            {},
        );
        const tablesAnyAttributes = Array.from(
            compiledDimension.tablesReferences,
        ).reduce<Record<string, Record<string, string | string[]>>>(
            (acc, tableReference) => {
                const table = tables[tableReference] as Table | undefined;
                if (table?.anyAttributes) {
                    acc[tableReference] = table.anyAttributes;
                }
                return acc;
            },
            {},
        );

        const compiledSql = compiledDimension.sql;


        const parameterReferences = getParameterReferences(
            compiledSql,
            typeof dimension.format === 'string' ? dimension.format : undefined,
        );

        validateParameterReferences(
            dimension.table,
            parameterReferences,
            availableParameters,
        );

        return {
            ...dimension,
            compiledSql,
            tablesReferences: Array.from(compiledDimension.tablesReferences),
            ...(Object.keys(tablesRequiredAttributes).length
                ? { tablesRequiredAttributes }
                : {}),
            ...(Object.keys(tablesAnyAttributes).length
                ? { tablesAnyAttributes }
                : {}),
            ...(parameterReferences.length > 0 ? { parameterReferences } : {}),
        };
    }

    compileDimensionSql(
        dimension: Dimension,
        tables: Record<string, Table>,
    ): { sql: string; tablesReferences: Set<string> } {


        const currentRef = `${dimension.table}.${dimension.name}`;
        const currentShortRef = dimension.name;
        let tablesReferences = new Set([dimension.table]);
        const sql = dimension.sql.replace(lightdashVariablePattern, (_, p1) => {
            if ([currentShortRef, currentRef].includes(p1)) {
                throw new CompileError(
                    `Dimension "${dimension.name}" in table "${dimension.table}" has a sql string referencing itself: "${dimension.sql}"`,
                    {},
                );
            }
            // eslint-disable-next-line @typescript-eslint/no-use-before-define
            const compiledReference = this.compileDimensionReference(
                p1,
                tables,
                dimension.table,
                { fieldType: 'dimension', fieldName: dimension.name },
            );
            tablesReferences = new Set([
                ...tablesReferences,
                ...compiledReference.tablesReferences,
            ]);
            return compiledReference.sql;
        });
        return { sql, tablesReferences };
    }

    compileCustomDimensionSql(
        dimension: CustomSqlDimension,
        tables: Record<string, Table>,
        availableParameters: string[],
    ): Pick<
        CompiledCustomSqlDimension,
        'compiledSql' | 'tablesReferences' | 'parameterReferences'
    > {
        const currentRef = dimension.id;
        let tablesReferences = new Set<string>([]);
        const compiledSql = dimension.sql.replace(
            lightdashVariablePattern,
            (_, p1) => {
                if (currentRef === p1) {
                    throw new CompileError(
                        `Dimension "${dimension.name}" in table "${dimension.table}" has a sql string referencing itself: "${dimension.sql}"`,
                        {},
                    );
                }

                const compiledReference = this.compileDimensionReference(
                    p1,
                    tables,
                    dimension.table,
                    {
                        fieldType: 'custom_dimension',
                        fieldName: dimension.name,
                    },
                );
                tablesReferences = new Set([
                    ...tablesReferences,
                    ...compiledReference.tablesReferences,
                ]);
                return compiledReference.sql;
            },
        );


        const parameterReferences = getParameterReferences(compiledSql);

        validateParameterReferences(
            dimension.table,
            parameterReferences,
            availableParameters,
        );

        return {
            compiledSql,
            tablesReferences: Array.from(tablesReferences),
            ...(parameterReferences.length > 0 ? { parameterReferences } : {}),
        };
    }

    compileCustomDimension(
        customDimension: CustomDimension,
        tables: Record<string, Table>,
        availableParameters: string[],
    ): CompiledCustomDimension {
        if (isCustomBinDimension(customDimension)) {
            return customDimension;
        }

        const compiledCustomDimensionSql = this.compileCustomDimensionSql(
            customDimension,
            tables,
            availableParameters,
        );

        return {
            ...customDimension,
            ...compiledCustomDimensionSql,
        };
    }

    compileDimensionReference(
        ref: string,
        tables: Record<string, Table>,
        currentTable: string,
        fieldContext?: FieldContext,
    ): { sql: string; tablesReferences: Set<string> } {


        if (ref === 'TABLE') {
            const fieldQuoteChar = this.warehouseClient.getFieldQuoteChar();
            return {
                sql:
                    tables[currentTable]?.nestedFrom?.elementSql ??
                    `${fieldQuoteChar}${currentTable}${fieldQuoteChar}`,
                tablesReferences: new Set([currentTable]),
            };
        }
        const { refTable, refName } = getParsedReference(ref, currentTable);


        const referencedTable = getReferencedTable(refTable, tables);

        const referencedDimension = referencedTable?.dimensions[refName];

        if (referencedDimension === undefined) {
            const fieldInfo = fieldContext
                ? ` in ${fieldContext.fieldType} "${fieldContext.fieldName}"`
                : '';
            throw new CompileError(
                `Model "${currentTable}"${fieldInfo} has a dimension reference: \${${ref}} which matches no dimension`,
                {},
            );
        }


        if (
            isCompiledDimension(referencedDimension) &&
            referencedDimension.tablesReferences
        ) {
            return {
                sql: `(${referencedDimension.compiledSql})`,
                tablesReferences: new Set(referencedDimension.tablesReferences),
            };
        }

        const compiledDimension = this.compileDimensionSql(
            referencedDimension,
            tables,
        );

        return {
            sql: `(${compiledDimension.sql})`,
            tablesReferences: new Set([
                referencedTable?.name || refTable,
                ...compiledDimension.tablesReferences,
            ]),
        };
    }

    compileMetricReference(
        ref: string,
        tables: Record<string, Table>,
        currentTable: string,
        availableParameters: string[],
        fieldContext?: FieldContext,
    ): {
        sql: string;
        tablesReferences: Set<string>;
        compiledRelativeDateFilters?: CompiledMetricRelativeDateFilter[];
        compiledTimestampFilters?: CompiledMetricTimestampFilter[];
    } {


        if (ref === 'TABLE') {
            const fieldQuoteChar = this.warehouseClient.getFieldQuoteChar();
            return {
                sql:
                    tables[currentTable]?.nestedFrom?.elementSql ??
                    `${fieldQuoteChar}${currentTable}${fieldQuoteChar}`,
                tablesReferences: new Set([currentTable]),
            };
        }

        const { refTable: refTableName, refName } = getParsedReference(
            ref,
            currentTable,
        );

        const referencedTable = getReferencedTable(refTableName, tables);
        const referencedMetric = referencedTable?.metrics[refName];

        if (referencedMetric === undefined) {
            const fieldInfo = fieldContext
                ? ` in ${fieldContext.fieldType} "${fieldContext.fieldName}"`
                : '';
            throw new CompileError(
                `Model "${currentTable}"${fieldInfo} has a metric reference: \${${ref}} which matches no metric`,
                {},
            );
        }

        // eslint-disable-next-line @typescript-eslint/no-use-before-define
        const compiledMetric = this.compileMetricSql(
            referencedMetric,
            tables,
            availableParameters,
        );
        return {
            sql: `(${compiledMetric.sql})`,
            tablesReferences: new Set([
                referencedTable?.name || refTableName,
                ...compiledMetric.tablesReferences,
            ]),
            compiledRelativeDateFilters:
                compiledMetric.compiledRelativeDateFilters,
            compiledTimestampFilters: compiledMetric.compiledTimestampFilters,
        };
    }

    compileExploreJoinSql(
        join: Pick<ExploreJoin, 'sqlOn' | 'table'>,
        tables: Record<string, Table>,
    ): { sql: string; tablesReferences: Set<string> } {
        const tablesReferences = new Set<string>([]);

        const sql = join.sqlOn.replace(lightdashVariablePattern, (_, p1) => {
            const compiledReference = this.compileDimensionReference(
                p1,
                tables,
                join.table,
                { fieldType: 'join', fieldName: join.table },
            );

            compiledReference.tablesReferences.forEach((value) =>
                tablesReferences.add(value),
            );
            return compiledReference.sql;
        });
        return { sql, tablesReferences };
    }

    compileJoin(
        join: ExploreJoin,
        tables: Record<string, Table>,
        availableParameters: string[],
    ): CompiledExploreJoin {
        const { sql, tablesReferences } = this.compileExploreJoinSql(
            {
                table: join.alias || join.table,
                sqlOn: join.sqlOn,
            },
            tables,
        );



        const nestedFrom = tables[join.table]?.nestedFrom;
        if (nestedFrom) {
            tablesReferences.add(nestedFrom.parentTable);
        }


        const parameterReferences = getParameterReferences(sql);

        validateParameterReferences(
            join.table,
            parameterReferences,
            availableParameters,
        );

        return {
            table: join.alias || join.table,
            sqlOn: join.sqlOn,
            type: join.type,
            compiledSqlOn: sql,
            tablesReferences: Array.from(tablesReferences),
            hidden: join.hidden,
            always: join.always,
            relationship: join.relationship,
            ...(parameterReferences.length > 0 ? { parameterReferences } : {}),
        };
    }
}

export const createDimensionWithGranularity = (
    dimensionName: string,
    baseTimeDimension: CompiledDimension,
    explore: Explore,
    warehouseSqlBuilder: WarehouseSqlBuilder,
    granularity: DateGranularity,
    availableParameters: string[],
) => {
    const newTimeInterval = dateGranularityToTimeFrameMap[granularity];
    const exploreCompiler = new ExploreCompiler(warehouseSqlBuilder);
    return exploreCompiler.compileDimension(
        {
            ...baseTimeDimension,
            name: dimensionName,


            timeIntervalBaseDimensionName:
                baseTimeDimension.timeIntervalBaseDimensionName ??
                baseTimeDimension.name,
            timeIntervalBaseDimensionType:
                baseTimeDimension.timeIntervalBaseDimensionType ??
                baseTimeDimension.type,
            type: timeFrameConfigs[newTimeInterval].getDimensionType(
                baseTimeDimension.type,
            ),
            timeInterval: newTimeInterval,
            label: explore.granularityLabels?.[newTimeInterval]
                ? `${baseTimeDimension.label} ${explore.granularityLabels[newTimeInterval]}`
                : `${baseTimeDimension.label} ${timeFrameConfigs[
                      newTimeInterval
                  ]
                      .getLabel()
                      .toLowerCase()}`,
            ...(explore.granularityLabels?.[newTimeInterval]
                ? {
                      timeIntervalLabel:
                          explore.granularityLabels[newTimeInterval],
                  }
                : {}),
            sql: timeFrameConfigs[newTimeInterval].getSql(
                warehouseSqlBuilder.getAdapterType(),
                newTimeInterval,
                baseTimeDimension.sql,
                timeFrameConfigs[newTimeInterval].getDimensionType(
                    baseTimeDimension.type,
                ),
                warehouseSqlBuilder.getStartOfWeek(),
            ),
        },
        explore.tables,
        availableParameters,
    );
};
