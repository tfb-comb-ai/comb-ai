// @ts-nocheck




import { getDataAppVizFieldIds } from '../ee/apps/dataAppVizFieldMapping';
import {
    CustomDimensionType,
    DimensionType,
    isCustomDimension,
    isDimension,
    isMetric,
    isTableCalculation,
    TableCalculationType,
    type ItemsMap,
} from '../types/field';
import type { MetricQuery } from '../types/metricQuery';
import type { PivotConfig, PivotConfiguration } from '../types/pivot';
import {
    ChartType,
    getHiddenTableFields,
    isCartesianChartConfig,
    type DataAppVizFieldMapping,
    type SavedChart,
    type SavedChartDAO,
} from '../types/savedCharts';
import assertUnreachable from '../utils/assertUnreachable';
import {
    getColumnAxisType,
    getTableCalculationAxisType,
    SortByDirection,
    VizAggregationOptions,
    VizIndexType,
} from '../visualizations/types';
import { normalizeIndexColumns } from './utils';

function getSortByForPivotConfiguration(
    partialPivot: Omit<PivotConfiguration, 'sortBy'>,
    metricQuery: MetricQuery,
): NonNullable<PivotConfiguration['sortBy']> | undefined {
    const {
        groupByColumns,
        indexColumn,
        valuesColumns,
        sortOnlyColumns,
        sortOnlyDimensions,
    } = partialPivot;

    const sortBy = metricQuery.sorts
        .map<NonNullable<PivotConfiguration['sortBy']>[number] | undefined>(
            (sort) => {
                const isGroupByColumn = groupByColumns?.some(
                    (col) => col.reference === sort.fieldId,
                );

                const isIndexColumn = normalizeIndexColumns(indexColumn).some(
                    (col) => col.reference === sort.fieldId,
                );

                const isValueColumn = valuesColumns?.some(
                    (col) => col.reference === sort.fieldId,
                );

                const isSortOnlyColumn = sortOnlyColumns?.some(
                    (col) => col.reference === sort.fieldId,
                );

                const isSortOnlyDimension = sortOnlyDimensions?.some(
                    (col) => col.reference === sort.fieldId,
                );


                if (
                    isGroupByColumn ||
                    isIndexColumn ||
                    isValueColumn ||
                    isSortOnlyColumn ||
                    isSortOnlyDimension
                ) {
                    return {
                        reference: sort.fieldId,
                        direction: sort.descending
                            ? SortByDirection.DESC
                            : SortByDirection.ASC,
                        nullsFirst: sort.nullsFirst,
                        pivotValues: sort.pivotValues,
                    };
                }

                return undefined;
            },
        )
        .filter((sort): sort is NonNullable<typeof sort> => sort !== undefined);

    if (sortBy.length === 0) {
        return undefined;
    }

    return sortBy;
}

const getIndexColumn = (
    groupByColumns: PivotConfiguration['groupByColumns'],
    valuesColumns: PivotConfiguration['valuesColumns'],
    fields: ItemsMap,
    metricQuery: MetricQuery,
    xField?: string,
) => {
    const groupByColumnsReferences =
        groupByColumns?.map((c) => c.reference) ?? [];
    const valuesColumnsReferences =
        valuesColumns?.map((c) => c.reference) ?? [];
    const sortFieldIds = new Set(metricQuery.sorts.map((s) => s.fieldId));





    const tableCalcNames = (metricQuery.tableCalculations || [])
        .filter((tc) => tc.name === xField || sortFieldIds.has(tc.name))
        .map((tc) => tc.name);

    const indexColumnNames = [
        ...metricQuery.dimensions,
        ...metricQuery.metrics,
        ...tableCalcNames,
    ].filter(
        (dim) =>
            !groupByColumnsReferences.includes(dim) &&
            !valuesColumnsReferences.includes(dim),
    );

    return indexColumnNames
        .map((dim) => {
            const field = fields[dim];

            if (!field) return undefined;

            if (isDimension(field)) {
                return {
                    reference: dim,
                    type: getColumnAxisType(field.type),
                };
            }

            if (isCustomDimension(field)) {

                const axisType =
                    field.type === CustomDimensionType.SQL
                        ? getColumnAxisType(field.dimensionType)
                        : getColumnAxisType(DimensionType.STRING);

                return {
                    reference: dim,
                    type: axisType,
                };
            }


            if (isTableCalculation(field)) {
                return {
                    reference: dim,
                    type: getTableCalculationAxisType(
                        field.type ?? TableCalculationType.NUMBER,
                    ),
                };
            }




            if (isMetric(field) && dim === xField) {
                return {
                    reference: dim,
                    type: VizIndexType.CATEGORY,
                };
            }

            return undefined;
        })
        .filter((col): col is NonNullable<typeof col> => col !== undefined);
};

function getTablePivotConfiguration(
    savedChart: Pick<SavedChartDAO, 'chartConfig' | 'pivotConfig'>,
    metricQuery: MetricQuery,
    fields: ItemsMap,
): PivotConfiguration | undefined {
    const { chartConfig, pivotConfig } = savedChart;

    if (chartConfig.type !== ChartType.TABLE) {
        throw new Error('Chart is not a table');
    }

    if (!pivotConfig) {
        return undefined;
    }


    const valuesColumns = [
        ...metricQuery.metrics.map((metric) => ({
            reference: metric,
            aggregation: VizAggregationOptions.ANY,
        })),
        ...(metricQuery.tableCalculations || []).map((tc) => ({
            reference: tc.name,
            aggregation: VizAggregationOptions.ANY,
        })),
    ].filter(
        (col) =>
            metricQuery.dimensions.includes(col.reference) ||
            metricQuery.metrics.includes(col.reference) ||
            (metricQuery.tableCalculations || []).some(
                (tc) => tc.name === col.reference,
            ),
    );

    const pivotColumns = pivotConfig.columns || [];





    const hiddenFieldIds = getHiddenTableFields(chartConfig);
    const sortFieldIds = new Set(metricQuery.sorts.map((s) => s.fieldId));





    const allPivotGroupByColumns = pivotColumns
        .map((col: string) => ({
            reference: col,
        }))
        .filter((col) => metricQuery.dimensions.includes(col.reference));

    const groupByColumns = allPivotGroupByColumns.filter(
        (col) => !hiddenFieldIds.includes(col.reference),
    );




    const sortOnlyPivotDimensions = allPivotGroupByColumns
        .filter(
            (col) =>
                hiddenFieldIds.includes(col.reference) &&
                sortFieldIds.has(col.reference),
        )
        .map((col) => ({ reference: col.reference }));






    const passthroughPivotDimensions = allPivotGroupByColumns
        .filter(
            (col) =>
                hiddenFieldIds.includes(col.reference) &&
                !sortFieldIds.has(col.reference),
        )
        .map((col) => ({ reference: col.reference }));






    const passthroughPivotRefs = new Set(
        passthroughPivotDimensions.map((c) => c.reference),
    );
    const pivotColumnsOrder = allPivotGroupByColumns.filter(
        (col) => !passthroughPivotRefs.has(col.reference),
    );



    const allGroupByColumnsForIndex = [
        ...groupByColumns,
        ...sortOnlyPivotDimensions,
        ...passthroughPivotDimensions,
    ];


    const indexColumn = getIndexColumn(
        allGroupByColumnsForIndex,
        valuesColumns,
        fields,
        metricQuery,
    );

    const partialPivotConfiguration: Omit<PivotConfiguration, 'sortBy'> = {
        indexColumn,
        valuesColumns,
        groupByColumns,
        ...(sortOnlyPivotDimensions.length > 0 && {
            sortOnlyDimensions: sortOnlyPivotDimensions,
            pivotColumnsOrder,
        }),
        ...(passthroughPivotDimensions.length > 0 && {
            passthroughDimensions: passthroughPivotDimensions,
        }),
    };

    const pivotConfiguration: PivotConfiguration = {
        ...partialPivotConfiguration,
        sortBy: getSortByForPivotConfiguration(
            partialPivotConfiguration,
            metricQuery,
        ),

        metricsAsRows: chartConfig.config?.metricsAsRows,
    };

    return pivotConfiguration;
}

function getCartesianPivotConfiguration(
    savedChart: Pick<SavedChartDAO, 'chartConfig' | 'pivotConfig'>,
    metricQuery: MetricQuery,
    fields: ItemsMap,
): PivotConfiguration | undefined {
    const { chartConfig, pivotConfig } = savedChart;

    if (chartConfig.type !== ChartType.CARTESIAN) {
        throw new Error('Chart is not a Cartesian chart');
    }

    if (!isCartesianChartConfig(chartConfig.config)) {
        throw new Error('Invalid cartesian chart config - no eCharts config');
    }

    const {
        layout: { xField, yField },
    } = chartConfig.config;

    if (pivotConfig?.columns && xField && yField) {

        const groupByColumns = pivotConfig.columns
            .map((pv) => ({
                reference: pv,
            }))
            .filter((col) => metricQuery.dimensions.includes(col.reference));


        const valuesColumns = yField
            .map((yf) => ({
                reference: yf,
                aggregation: VizAggregationOptions.ANY,
            }))
            .filter(
                (col) =>
                    metricQuery.dimensions.includes(col.reference) ||
                    metricQuery.metrics.includes(col.reference) ||
                    (metricQuery.tableCalculations || []).some(
                        (tc) => tc.name === col.reference,
                    ),
            );




        const valuesRefs = new Set(valuesColumns.map((c) => c.reference));
        const sortOnlyMetrics = metricQuery.sorts
            .filter(
                (sort) =>
                    sort.fieldId !== xField &&
                    !valuesRefs.has(sort.fieldId) &&
                    (metricQuery.metrics.includes(sort.fieldId) ||
                        (metricQuery.tableCalculations || []).some(
                            (tc) => tc.name === sort.fieldId,
                        )),
            )
            .map((sort) => ({
                reference: sort.fieldId,
                aggregation: VizAggregationOptions.ANY,
            }));




        const allValuesColumns = [...valuesColumns, ...sortOnlyMetrics];
        const indexColumn = getIndexColumn(
            groupByColumns,
            allValuesColumns,
            fields,
            metricQuery,
            xField,
        );

        const partialPivotConfiguration: Omit<PivotConfiguration, 'sortBy'> = {
            indexColumn,
            valuesColumns,
            groupByColumns,
            ...(sortOnlyMetrics.length > 0 && {
                sortOnlyColumns: sortOnlyMetrics,
            }),
        };

        const pivotConfiguration: PivotConfiguration = {
            ...partialPivotConfiguration,
            sortBy: getSortByForPivotConfiguration(
                partialPivotConfiguration,
                metricQuery,
            ),
        };

        return pivotConfiguration;
    }
    return undefined;
}

function isValid(pivotConfiguration: PivotConfiguration): boolean {
    const { groupByColumns, valuesColumns, indexColumn } = pivotConfiguration;

    const indexColumns = normalizeIndexColumns(indexColumn);

    if (valuesColumns.length === 0) {
        return false;
    }

    if (!groupByColumns || groupByColumns.length === 0) {
        return false;
    }


    const indexRefs = new Set(indexColumns.map((c) => c.reference));
    const overlapping = groupByColumns
        .map((c) => c.reference)
        .filter((ref) => indexRefs.has(ref));
    if (overlapping.length > 0) {
        return false;
    }

    return true;
}







export function deriveDataAppVizPivotConfiguration(
    fieldMapping: DataAppVizFieldMapping | undefined,
    pivotConfig: SavedChart['pivotConfig'],
    metricQuery: MetricQuery,
    fields: ItemsMap,
): PivotConfiguration | undefined {
    if (!fieldMapping || !pivotConfig?.columns.length) {
        return undefined;
    }

    const mappedFieldIds = new Set(
        Object.values(fieldMapping).flatMap(getDataAppVizFieldIds),
    );
    const groupByColumns = pivotConfig.columns
        .filter(
            (fieldId) =>
                mappedFieldIds.has(fieldId) &&
                metricQuery.dimensions.includes(fieldId),
        )
        .map((reference) => ({ reference }));
    const valuesColumns = [
        ...metricQuery.metrics,
        ...(metricQuery.tableCalculations ?? []).map(({ name }) => name),
    ]
        .filter((fieldId) => mappedFieldIds.has(fieldId))
        .map((reference) => ({
            reference,
            aggregation: VizAggregationOptions.ANY,
        }));
    const indexColumn = getIndexColumn(
        groupByColumns,
        valuesColumns,
        fields,
        metricQuery,
    );
    const partialPivotConfiguration: Omit<PivotConfiguration, 'sortBy'> = {
        indexColumn,
        valuesColumns,
        groupByColumns,
    };
    const pivotConfiguration: PivotConfiguration = {
        ...partialPivotConfiguration,
        sortBy: getSortByForPivotConfiguration(
            partialPivotConfiguration,
            metricQuery,
        ),
    };

    return isValid(pivotConfiguration) ? pivotConfiguration : undefined;
}
export function derivePivotConfigurationFromChart(
    savedChart: Pick<SavedChartDAO, 'chartConfig' | 'pivotConfig'>,
    metricQuery: MetricQuery,
    fields: ItemsMap,
): PivotConfiguration | undefined {
    const { chartConfig } = savedChart;
    const { type } = chartConfig;

    let newConfig: PivotConfiguration | undefined;
    switch (type) {
        case ChartType.TABLE:
            newConfig = getTablePivotConfiguration(
                savedChart,
                metricQuery,
                fields,
            );
            break;
        case ChartType.CARTESIAN:
            newConfig = getCartesianPivotConfiguration(
                savedChart,
                metricQuery,
                fields,
            );
            break;
        case ChartType.PIE:
        case ChartType.FUNNEL:
        case ChartType.TREEMAP:
        case ChartType.GAUGE:
        case ChartType.CUSTOM:
        case ChartType.BIG_NUMBER:
        case ChartType.MAP:
        case ChartType.SANKEY:
            newConfig = undefined;
            break;
        case ChartType.DATA_APP_VIZ:
            newConfig = deriveDataAppVizPivotConfiguration(
                chartConfig.config?.fieldMapping,
                savedChart.pivotConfig,
                metricQuery,
                fields,
            );
            break;
        default:
            return assertUnreachable(type, `Unknown chart type ${type}`);
    }


    if (newConfig && isValid(newConfig)) {
        return newConfig;
    }

    return undefined;
}






export function derivePivotConfigurationFromPivotConfig(
    pivotConfig: PivotConfig,
    metricQuery: MetricQuery,
    fields: ItemsMap,
): PivotConfiguration | undefined {
    return derivePivotConfigurationFromChart(
        {
            chartConfig: {
                type: ChartType.TABLE,
                config: { metricsAsRows: pivotConfig.metricsAsRows },
            },
            pivotConfig: { columns: pivotConfig.pivotDimensions },
        },
        metricQuery,
        fields,
    );
}
