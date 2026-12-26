// @ts-nocheck
import { type AnyType } from '../types/any';
import {
    type DbtManifest,
    type DbtModelLightdashMetric,
    type DbtModelNode,
} from '../types/dbt';
import {
    MetricFlowAggregation,
    type DbtSemanticFilter,
    type DbtSemanticMeasure,
    type DbtSemanticMetric,
    type DbtSemanticMetricInput,
    type DbtSemanticModel,
} from '../types/dbtSemanticLayer';
import { MetricType } from '../types/field';
import { getManifestNamespaceKey, qualifyManifestNames } from './qualifiedName';










const isSemanticMetric = (value: unknown): value is DbtSemanticMetric => {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const candidate = value as Record<string, unknown>;
    return (
        typeof candidate.name === 'string' &&
        typeof candidate.type === 'string' &&
        typeof candidate.type_params === 'object' &&
        candidate.type_params !== null
    );
};

const MEASURE_AGG_TO_METRIC_TYPE: Partial<
    Record<MetricFlowAggregation, MetricType>
> = {
    [MetricFlowAggregation.SUM]: MetricType.SUM,
    [MetricFlowAggregation.MIN]: MetricType.MIN,
    [MetricFlowAggregation.MAX]: MetricType.MAX,
    [MetricFlowAggregation.COUNT_DISTINCT]: MetricType.COUNT_DISTINCT,
    [MetricFlowAggregation.AVERAGE]: MetricType.AVERAGE,
    [MetricFlowAggregation.PERCENTILE]: MetricType.PERCENTILE,
    [MetricFlowAggregation.MEDIAN]: MetricType.MEDIAN,
    [MetricFlowAggregation.COUNT]: MetricType.COUNT,


    [MetricFlowAggregation.SUM_BOOLEAN]: MetricType.SUM,
};

const SIMPLE_COLUMN_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;






const measuresOf = (semanticModel: DbtSemanticModel): DbtSemanticMeasure[] =>
    Array.isArray(semanticModel.measures) ? semanticModel.measures : [];









const measureSql = (measure: DbtSemanticMeasure): string => {
    const expr = measure.expr ?? measure.name;
    const qualified = SIMPLE_COLUMN_REGEX.test(expr)
        ? `\${TABLE}.${expr}`
        : expr;
    if (measure.agg === MetricFlowAggregation.SUM_BOOLEAN) {
        return `CASE WHEN (${qualified}) THEN 1 ELSE 0 END`;
    }
    return qualified;
};






const resolveModelName = (
    semanticModel: DbtSemanticModel,
    modelNamesByUniqueId: Record<string, string>,
): string | null => {
    const dependsOnNodes = Array.isArray(semanticModel.depends_on?.nodes)
        ? semanticModel.depends_on.nodes
        : [];
    const modelNodeId = dependsOnNodes.find((node) =>
        node.startsWith('model.'),
    );
    if (modelNodeId && modelNamesByUniqueId[modelNodeId]) {
        return modelNamesByUniqueId[modelNodeId];
    }
    return null;
};







const extractWhereTemplates = (filter: DbtSemanticFilter): string[] | null => {
    if (filter === null || filter === undefined) {
        return [];
    }
    if (typeof filter === 'string') {
        return [filter];
    }
    if (typeof filter === 'object' && Array.isArray(filter.where_filters)) {
        const templates: string[] = [];
        const allValid = filter.where_filters.every((whereFilter) => {
            const template = whereFilter?.where_sql_template;
            if (typeof template !== 'string') {
                return false;
            }
            templates.push(template);
            return true;
        });
        return allValid ? templates : null;
    }
    return null;
};









const resolveDimensionSql = (
    path: string,
    semanticModel: DbtSemanticModel,
): string | null => {
    const entities = Array.isArray(semanticModel.entities)
        ? semanticModel.entities
        : [];
    const dimensions = Array.isArray(semanticModel.dimensions)
        ? semanticModel.dimensions
        : [];
    const parts = path.split('__');
    for (let i = 1; i < parts.length; i += 1) {
        const entityName = parts.slice(0, i).join('__');
        const dimensionName = parts.slice(i).join('__');
        if (entities.some((entity) => entity.name === entityName)) {
            const dimension = dimensions.find(
                (candidate) => candidate.name === dimensionName,
            );
            if (dimension) {
                const expr = dimension.expr ?? dimension.name;
                return SIMPLE_COLUMN_REGEX.test(expr)
                    ? `\${TABLE}.${expr}`
                    : `(${expr})`;
            }
        }
    }
    return null;
};

const DIMENSION_REF_REGEX =
    /\{\{\s*Dimension\(\s*(['"])([^'"]*)\1\s*\)\s*\}\}/g;
const JINJA_RESIDUE_REGEX = /\{\{|\{%/;

type FilterTranslation = { conditions: string[] } | { error: string };








const translateWhereFilters = (
    filters: DbtSemanticFilter[],
    semanticModel: DbtSemanticModel,
): FilterTranslation => {
    const conditions: string[] = [];
    for (let i = 0; i < filters.length; i += 1) {
        const templates = extractWhereTemplates(filters[i]);
        if (templates === null) {
            return { error: 'has a filter in an unrecognised format' };
        }
        for (let j = 0; j < templates.length; j += 1) {
            let unresolvedPath: string | null = null;
            const sql = templates[j]
                .trim()
                .replace(
                    DIMENSION_REF_REGEX,
                    (match: string, _quote: string, path: string) => {
                        const dimensionSql = resolveDimensionSql(
                            path,
                            semanticModel,
                        );
                        if (dimensionSql === null) {
                            unresolvedPath = path;
                            return match;
                        }
                        return dimensionSql;
                    },
                );
            if (unresolvedPath !== null) {
                return {
                    error: `filter references dimension "${unresolvedPath}" which does not resolve on semantic model "${semanticModel.name}" (cross-model filters are not supported)`,
                };
            }
            if (JINJA_RESIDUE_REGEX.test(sql)) {
                return {
                    error: 'filter uses template functions other than Dimension(), which are not supported',
                };
            }
            if (sql.length > 0) {
                conditions.push(sql);
            }
        }
    }
    return { conditions };
};

export type TranslateMetricFlowArgs = {

    semanticModels: Record<string, DbtSemanticModel>;

    metrics: Record<string, AnyType>;

    modelNamesByUniqueId: Record<string, string>;
};

export type TranslateMetricFlowResult = {

    metricsByModel: Record<string, Record<string, DbtModelLightdashMetric>>;
    warnings: string[];
    translatedCount: number;
    skippedCount: number;
};












export const translateMetricFlowMetrics = ({
    semanticModels,
    metrics,
    modelNamesByUniqueId,
}: TranslateMetricFlowArgs): TranslateMetricFlowResult => {
    const warnings: string[] = [];
    const metricsByModel: Record<
        string,
        Record<string, DbtModelLightdashMetric>
    > = {};
    let translatedCount = 0;
    let skippedCount = 0;
    const semanticMetrics = Object.values(metrics).filter(isSemanticMetric);
    const getAutoMetricUniqueId = (
        semanticModel: DbtSemanticModel,
        measure: DbtSemanticMeasure,
    ): string =>
        `${semanticModel.unique_id}\u0000create_metric\u0000${measure.name}`;
    const explicitMetricNamespaceKeys = new Set(
        semanticMetrics
            .map((metric) => getManifestNamespaceKey(metric, metric.name))
            .filter((key): key is string => key !== undefined),
    );
    const unnamespacedExplicitMetricNames = new Set(
        semanticMetrics
            .filter(
                (metric) =>
                    getManifestNamespaceKey(metric, metric.name) === undefined,
            )
            .map((metric) => metric.name),
    );
    const autoMetricCandidates = Object.values(semanticModels).flatMap(
        (semanticModel) =>
            measuresOf(semanticModel)
                .filter((measure) => {
                    if (!measure.create_metric) return false;
                    const namespaceKey = getManifestNamespaceKey(
                        semanticModel,
                        measure.name,
                    );
                    return namespaceKey !== undefined
                        ? !explicitMetricNamespaceKeys.has(namespaceKey)
                        : !unnamespacedExplicitMetricNames.has(measure.name);
                })
                .map((measure) => ({ semanticModel, measure })),
    );
    const resolvedMetricNamesByUniqueId = qualifyManifestNames(
        [
            ...semanticMetrics.map((metric) => ({
                uniqueId: metric.unique_id,
                name: metric.name,
                lightdash_source_name: metric.lightdash_source_name,
                package_name: metric.package_name,
            })),
            ...autoMetricCandidates.map(({ semanticModel, measure }) => ({
                uniqueId: getAutoMetricUniqueId(semanticModel, measure),
                name: measure.name,
                lightdash_source_name: semanticModel.lightdash_source_name,
                package_name: semanticModel.package_name,
            })),
        ],
        'metric',
    );
    const getMetricName = (metric: DbtSemanticMetric): string =>
        resolvedMetricNamesByUniqueId.get(metric.unique_id) ?? metric.name;
    const getAutoMetricName = (
        semanticModel: DbtSemanticModel,
        measure: DbtSemanticMeasure,
    ): string =>
        resolvedMetricNamesByUniqueId.get(
            getAutoMetricUniqueId(semanticModel, measure),
        ) ?? measure.name;

    const autoMetricNamesByName = new Map<string, string>();
    const autoMetricNamesByNamespaceAndName = new Map<string, string>();
    autoMetricCandidates.forEach(({ semanticModel, measure }) => {
        const resolvedName = getAutoMetricName(semanticModel, measure);
        autoMetricNamesByName.set(measure.name, resolvedName);
        const namespaceKey = getManifestNamespaceKey(
            semanticModel,
            measure.name,
        );
        if (namespaceKey !== undefined) {
            autoMetricNamesByNamespaceAndName.set(namespaceKey, resolvedName);
        }
    });
    const resolveAutoMetricName = (
        parentMetric: DbtSemanticMetric,
        metricName: string,
    ): string | undefined => {
        const namespaceKey = getManifestNamespaceKey(parentMetric, metricName);
        return (
            (namespaceKey !== undefined
                ? autoMetricNamesByNamespaceAndName.get(namespaceKey)
                : undefined) ?? autoMetricNamesByName.get(metricName)
        );
    };


    const measureIndex = new Map<
        string,
        { semanticModel: DbtSemanticModel; measure: DbtSemanticMeasure }
    >();
    const measureIndexByNamespaceAndName = new Map<
        string,
        { semanticModel: DbtSemanticModel; measure: DbtSemanticMeasure }
    >();
    const semanticModelsByName = new Map<string, DbtSemanticModel>();
    const semanticModelsByNamespaceAndName = new Map<
        string,
        DbtSemanticModel
    >();
    Object.values(semanticModels).forEach((semanticModel) => {
        semanticModelsByName.set(semanticModel.name, semanticModel);
        const semanticModelKey = getManifestNamespaceKey(
            semanticModel,
            semanticModel.name,
        );
        if (semanticModelKey !== undefined) {
            semanticModelsByNamespaceAndName.set(
                semanticModelKey,
                semanticModel,
            );
        }
        measuresOf(semanticModel).forEach((measure) => {
            measureIndex.set(measure.name, { semanticModel, measure });
            const measureKey = getManifestNamespaceKey(
                semanticModel,
                measure.name,
            );
            if (measureKey !== undefined) {
                measureIndexByNamespaceAndName.set(measureKey, {
                    semanticModel,
                    measure,
                });
            }
        });
    });




    const metricDefsByName = new Map<string, DbtSemanticMetric>();
    const metricDefsByNamespaceAndName = new Map<string, DbtSemanticMetric>();
    semanticMetrics.forEach((metric) => {
        metricDefsByName.set(metric.name, metric);
        const namespaceKey = getManifestNamespaceKey(metric, metric.name);
        if (namespaceKey !== undefined) {
            metricDefsByNamespaceAndName.set(namespaceKey, metric);
        }
    });
    const resolveMetricDefinition = (
        parentMetric: DbtSemanticMetric,
        metricName: string,
    ): DbtSemanticMetric | undefined => {
        const namespaceKey = getManifestNamespaceKey(parentMetric, metricName);
        return (
            (namespaceKey !== undefined
                ? metricDefsByNamespaceAndName.get(namespaceKey)
                : undefined) ?? metricDefsByName.get(metricName)
        );
    };



    const modelByTranslatedMetric = new Map<string, string>();

    const addMetric = (
        modelName: string,
        metricName: string,
        definition: DbtModelLightdashMetric,
    ) => {
        if (!metricsByModel[modelName]) {
            metricsByModel[modelName] = {};
        }
        metricsByModel[modelName][metricName] = definition;
        modelByTranslatedMetric.set(metricName, modelName);
    };




    const buildMeasureMetric = (
        semanticModel: DbtSemanticModel,
        measure: DbtSemanticMeasure,
        filterConditions: string[],
        overrides: {
            label?: string | null;
            description?: string | null;
            hidden?: boolean | null;
            groupLabel?: string | null;
        },
    ):
        | { modelName: string; definition: DbtModelLightdashMetric }
        | { error: string } => {
        const metricType = MEASURE_AGG_TO_METRIC_TYPE[measure.agg];
        if (!metricType) {
            return {
                error: `measure aggregation "${measure.agg}" is not supported`,
            };
        }

        const modelName = resolveModelName(semanticModel, modelNamesByUniqueId);
        if (!modelName) {
            return {
                error: `could not resolve the dbt model for semantic model "${semanticModel.name}"`,
            };
        }

        const baseSql = measureSql(measure);
        const sql =
            filterConditions.length > 0
                ? `CASE WHEN ${filterConditions
                      .map((condition) => `(${condition})`)
                      .join(' AND ')} THEN (${baseSql}) END`
                : baseSql;


        const definition: DbtModelLightdashMetric = {
            type: metricType,
            sql,
            label: overrides.label ?? measure.label ?? undefined,
            description:
                overrides.description ?? measure.description ?? undefined,
            hidden:
                overrides.hidden ?? measure.config?.meta?.hidden ?? undefined,
            group_label:
                overrides.groupLabel ??
                measure.config?.meta?.group_label ??
                undefined,
        };

        if (metricType === MetricType.PERCENTILE) {
            const p = measure.agg_params?.percentile;
            if (typeof p !== 'number' || Number.isNaN(p)) {


                return {
                    error: `percentile aggregation requires a numeric agg_params.percentile (got ${JSON.stringify(
                        p,
                    )})`,
                };
            }




            definition.percentile = p <= 1 ? p * 100 : p;
        }

        return { modelName, definition };
    };




    const resolveSimpleMetricMeasure = (
        metric: DbtSemanticMetric,
    ):
        | {
              semanticModel: DbtSemanticModel;
              measure: DbtSemanticMeasure;
              filters: DbtSemanticFilter[];
          }
        | { error: string } => {
        const filters: DbtSemanticFilter[] = [];
        if (metric.filter !== null && metric.filter !== undefined) {
            filters.push(metric.filter);
        }

        const measureRef = metric.type_params.measure;
        const inlineAggParams = metric.type_params.metric_aggregation_params;

        if (measureRef?.name) {
            if (measureRef.filter !== null && measureRef.filter !== undefined) {
                filters.push(measureRef.filter);
            }
            const namespaceKey = getManifestNamespaceKey(
                metric,
                measureRef.name,
            );
            const indexed =
                (namespaceKey !== undefined
                    ? measureIndexByNamespaceAndName.get(namespaceKey)
                    : undefined) ?? measureIndex.get(measureRef.name);
            if (!indexed) {
                return {
                    error: `referenced measure "${measureRef.name}" was not found in any semantic model`,
                };
            }
            return { ...indexed, filters };
        }
        if (inlineAggParams) {
            const namespaceKey = getManifestNamespaceKey(
                metric,
                inlineAggParams.semantic_model,
            );
            const semanticModel =
                (namespaceKey !== undefined
                    ? semanticModelsByNamespaceAndName.get(namespaceKey)
                    : undefined) ??
                semanticModelsByName.get(inlineAggParams.semantic_model);
            if (!semanticModel) {
                return {
                    error: `semantic model "${inlineAggParams.semantic_model}" was not found`,
                };
            }
            return {
                semanticModel,
                measure: {
                    name: metric.name,
                    agg: inlineAggParams.agg,
                    expr: inlineAggParams.expr ?? metric.type_params.expr,
                    agg_params: inlineAggParams.agg_params,
                },
                filters,
            };
        }
        return { error: 'no measure reference found' };
    };

    const skip = (metricName: string, reason: string) => {
        warnings.push(`Skipped MetricFlow metric "${metricName}": ${reason}.`);
        skippedCount += 1;
    };



    const deferredMultiMetricDefs: DbtSemanticMetric[] = [];
    Object.entries(metrics).forEach(([manifestKey, rawMetric]) => {
        if (!isSemanticMetric(rawMetric)) {
            const name =
                typeof rawMetric === 'object' &&
                rawMetric !== null &&
                typeof (rawMetric as { name?: unknown }).name === 'string'
                    ? (rawMetric as { name: string }).name
                    : manifestKey;
            skip(name, 'malformed metric definition in the manifest');
            return;
        }
        const metric = rawMetric;

        if (metric.type === 'ratio' || metric.type === 'derived') {
            deferredMultiMetricDefs.push(metric);
            return;
        }

        if (metric.type !== 'simple') {
            skip(
                metric.name,
                `metric type "${metric.type}" is not supported yet`,
            );
            return;
        }

        const resolved = resolveSimpleMetricMeasure(metric);
        if ('error' in resolved) {
            skip(metric.name, resolved.error);
            return;
        }

        const filterTranslation = translateWhereFilters(
            resolved.filters,
            resolved.semanticModel,
        );
        if ('error' in filterTranslation) {
            skip(metric.name, filterTranslation.error);
            return;
        }

        const built = buildMeasureMetric(
            resolved.semanticModel,
            resolved.measure,
            filterTranslation.conditions,
            {
                label: metric.label,
                description: metric.description,
                hidden: metric.config?.meta?.hidden,
                groupLabel: metric.config?.meta?.group_label,
            },
        );
        if ('error' in built) {
            skip(metric.name, built.error);
            return;
        }

        addMetric(built.modelName, getMetricName(metric), built.definition);
        translatedCount += 1;
    });




    Object.values(semanticModels).forEach((semanticModel) => {
        measuresOf(semanticModel).forEach((measure) => {
            if (!measure.create_metric) {
                return;
            }
            const namespaceKey = getManifestNamespaceKey(
                semanticModel,
                measure.name,
            );
            const hasExplicitMetric =
                namespaceKey !== undefined
                    ? metricDefsByNamespaceAndName.has(namespaceKey)
                    : metricDefsByName.has(measure.name);
            if (hasExplicitMetric) {


                return;
            }
            const built = buildMeasureMetric(semanticModel, measure, [], {
                label: measure.label,
                description: measure.description,
            });
            if ('error' in built) {
                skip(measure.name, built.error);
                return;
            }
            const metricName = getAutoMetricName(semanticModel, measure);
            if (metricsByModel[built.modelName]?.[metricName]) {

                return;
            }
            addMetric(built.modelName, metricName, built.definition);
            translatedCount += 1;
        });
    });





    type ResolvedInput = {
        ref: string;
        modelName: string;
        helper?: { name: string; definition: DbtModelLightdashMetric };
    };
    const resolveMetricInput = (
        parentMetric: DbtSemanticMetric,
        input: DbtSemanticMetricInput,
        helperSuffix: string,
    ): { value: ResolvedInput } | { error: string } => {
        if (typeof input?.name !== 'string' || input.name.length === 0) {
            return { error: 'input metric reference is missing a name' };
        }
        if (input.offset_window || input.offset_to_grain) {
            return {
                error: `input metric "${input.name}" uses offset_window/offset_to_grain, which is not supported`,
            };
        }


        const extraFilters: DbtSemanticFilter[] = [];
        if (parentMetric.filter !== null && parentMetric.filter !== undefined) {
            extraFilters.push(parentMetric.filter);
        }
        if (input.filter !== null && input.filter !== undefined) {
            extraFilters.push(input.filter);
        }

        if (extraFilters.length === 0) {
            const inputMetric = resolveMetricDefinition(
                parentMetric,
                input.name,
            );
            const inputMetricName = inputMetric
                ? getMetricName(inputMetric)
                : (resolveAutoMetricName(parentMetric, input.name) ??
                  input.name);
            const modelName = modelByTranslatedMetric.get(inputMetricName);
            if (!modelName) {
                return {
                    error: `input metric "${input.name}" was not translated to a Lightdash metric`,
                };
            }
            return {
                value: { ref: `\${${inputMetricName}}`, modelName },
            };
        }



        const inputDef = resolveMetricDefinition(parentMetric, input.name);
        let resolved: {
            semanticModel: DbtSemanticModel;
            measure: DbtSemanticMeasure;
            filters: DbtSemanticFilter[];
        };
        if (inputDef) {
            if (inputDef.type !== 'simple') {
                return {
                    error: `filtered input metric "${input.name}" is not a simple metric`,
                };
            }
            const resolvedSimple = resolveSimpleMetricMeasure(inputDef);
            if ('error' in resolvedSimple) {
                return {
                    error: `input metric "${input.name}": ${resolvedSimple.error}`,
                };
            }
            resolved = resolvedSimple;
        } else {
            const namespaceKey = getManifestNamespaceKey(
                parentMetric,
                input.name,
            );
            const indexed =
                (namespaceKey !== undefined
                    ? measureIndexByNamespaceAndName.get(namespaceKey)
                    : undefined) ?? measureIndex.get(input.name);
            if (!indexed) {
                return {
                    error: `input metric "${input.name}" was not found in the manifest`,
                };
            }
            resolved = { ...indexed, filters: [] };
        }

        const filterTranslation = translateWhereFilters(
            [...resolved.filters, ...extraFilters],
            resolved.semanticModel,
        );
        if ('error' in filterTranslation) {
            return {
                error: `input metric "${input.name}" ${filterTranslation.error}`,
            };
        }

        const built = buildMeasureMetric(
            resolved.semanticModel,
            resolved.measure,
            filterTranslation.conditions,
            { label: null, description: null },
        );
        if ('error' in built) {
            return { error: `input metric "${input.name}": ${built.error}` };
        }

        const helperName = `${getMetricName(parentMetric)}_${helperSuffix}`;
        if (
            modelByTranslatedMetric.has(helperName) ||
            metricsByModel[built.modelName]?.[helperName]
        ) {
            return {
                error: `helper metric name "${helperName}" collides with an existing metric`,
            };
        }
        return {
            value: {
                ref: `\${${helperName}}`,
                modelName: built.modelName,
                helper: {
                    name: helperName,
                    definition: {
                        ...built.definition,
                        label: undefined,
                        description: undefined,
                        hidden: true,
                    },
                },
            },
        };
    };



    const commitMultiMetric = (
        metric: DbtSemanticMetric,
        inputs: ResolvedInput[],
        sql: string,
    ): { error: string } | undefined => {
        const modelNames = new Set(inputs.map((input) => input.modelName));
        if (modelNames.size > 1) {
            return {
                error: `its input metrics live on different models (${[
                    ...modelNames,
                ].join(
                    ', ',
                )}); cross-model ${metric.type} metrics are not supported`,
            };
        }
        const [modelName] = [...modelNames];
        inputs.forEach((input) => {
            if (input.helper) {
                addMetric(
                    modelName,
                    input.helper.name,
                    input.helper.definition,
                );
            }
        });
        addMetric(modelName, getMetricName(metric), {
            type: MetricType.NUMBER,
            sql,
            label: metric.label ?? undefined,
            description: metric.description ?? undefined,
            hidden: metric.config?.meta?.hidden ?? undefined,
            group_label: metric.config?.meta?.group_label ?? undefined,
        });
        translatedCount += 1;
        return undefined;
    };

    const translateMultiMetric = (
        metric: DbtSemanticMetric,
    ): { error: string } | undefined => {
        if (metric.type === 'ratio') {
            const numeratorInput = metric.type_params.numerator;
            const denominatorInput = metric.type_params.denominator;
            if (!numeratorInput?.name || !denominatorInput?.name) {
                return {
                    error: 'ratio metric is missing a numerator or denominator',
                };
            }
            const numerator = resolveMetricInput(
                metric,
                numeratorInput,
                'numerator',
            );
            if ('error' in numerator) {
                return numerator;
            }
            const denominator = resolveMetricInput(
                metric,
                denominatorInput,
                'denominator',
            );
            if ('error' in denominator) {
                return denominator;
            }


            return commitMultiMetric(
                metric,
                [numerator.value, denominator.value],
                `(${numerator.value.ref} * 1.0) / NULLIF(${denominator.value.ref}, 0)`,
            );
        }


        const { expr, metrics: inputDefs } = metric.type_params;
        if (
            typeof expr !== 'string' ||
            expr.length === 0 ||
            !Array.isArray(inputDefs) ||
            inputDefs.length === 0
        ) {
            return {
                error: 'derived metric is missing an expr or input metrics',
            };
        }

        const resolvedInputs: { token: string; value: ResolvedInput }[] = [];
        let inputError: string | null = null;
        inputDefs.some((input) => {
            const result = resolveMetricInput(
                metric,
                input,
                input?.alias ?? input?.name ?? 'input',
            );
            if ('error' in result) {
                inputError = result.error;
                return true;
            }
            resolvedInputs.push({
                token: input.alias ?? input.name,
                value: result.value,
            });
            return false;
        });
        if (inputError !== null) {
            return { error: inputError };
        }




        const sql = resolvedInputs
            .sort((a, b) => b.token.length - a.token.length)
            .reduce((acc, { token, value }) => {
                const escapedToken = token.replace(
                    /[.*+?^${}()|[\]\\]/g,
                    '\\$&',
                );
                return acc.replace(
                    new RegExp(`\\b${escapedToken}\\b`, 'g'),
                    () => value.ref,
                );
            }, expr.trim());

        return commitMultiMetric(
            metric,
            resolvedInputs.map((input) => input.value),
            sql,
        );
    };




    let pendingMultiMetrics = deferredMultiMetricDefs;
    const lastMultiMetricErrors = new Map<string, string>();
    let previousPendingCount = Number.POSITIVE_INFINITY;
    while (
        pendingMultiMetrics.length > 0 &&
        pendingMultiMetrics.length < previousPendingCount
    ) {
        previousPendingCount = pendingMultiMetrics.length;
        pendingMultiMetrics = pendingMultiMetrics.filter((metric) => {
            const result = translateMultiMetric(metric);
            if (result === undefined) {
                lastMultiMetricErrors.delete(metric.name);
                return false;
            }
            lastMultiMetricErrors.set(metric.name, result.error);
            return true;
        });
    }
    pendingMultiMetrics.forEach((metric) => {
        skip(
            metric.name,
            lastMultiMetricErrors.get(metric.name) ??
                `metric type "${metric.type}" could not be translated`,
        );
    });

    return { metricsByModel, warnings, translatedCount, skippedCount };
};

export type ApplyMetricFlowMetricsResult = {
    models: DbtModelNode[];
    warnings: string[];
    translatedCount: number;
    skippedCount: number;

    error: string | null;
};








export const applyMetricFlowMetricsToModels = (
    models: DbtModelNode[],
    manifest: Pick<DbtManifest, 'semantic_models' | 'metrics'>,
): ApplyMetricFlowMetricsResult => {
    const noop: ApplyMetricFlowMetricsResult = {
        models,
        warnings: [],
        translatedCount: 0,
        skippedCount: 0,
        error: null,
    };
    const semanticModels = manifest.semantic_models;
    if (!semanticModels || Object.keys(semanticModels).length === 0) {
        return noop;
    }

    let modelNamesByUniqueId: Record<string, string>;
    let translation: TranslateMetricFlowResult;
    try {
        const resolvedModelNamesByUniqueId = qualifyManifestNames(
            models.map((model) => ({
                uniqueId: model.unique_id,
                name: model.name,
                lightdash_source_name: model.lightdash_source_name,
                package_name: model.package_name,
            })),
            'model',
        );
        modelNamesByUniqueId = Object.fromEntries(
            models.map((model) => [
                model.unique_id,
                resolvedModelNamesByUniqueId.get(model.unique_id) ?? model.name,
            ]),
        );
        translation = translateMetricFlowMetrics({
            semanticModels,
            metrics: manifest.metrics ?? {},
            modelNamesByUniqueId,
        });
    } catch (e) {
        return {
            ...noop,
            error: e instanceof Error ? e.message : String(e),
        };
    }

    const { metricsByModel, warnings, translatedCount, skippedCount } =
        translation;

    return {
        models: models.map((model) => {
            const resolvedModelName =
                modelNamesByUniqueId[model.unique_id] ?? model.name;
            const modelMetrics = metricsByModel[resolvedModelName];
            if (!modelMetrics) {
                return model;
            }
            return {
                ...model,
                meta: {
                    ...model.meta,
                    metrics: { ...modelMetrics, ...model.meta.metrics },
                },
            };
        }),
        warnings,
        translatedCount,
        skippedCount,
        error: null,
    };
};
