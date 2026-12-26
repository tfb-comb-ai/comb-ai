// @ts-nocheck
import { getReferencedDimensionCaseInsensitive } from '../compiler/referenceLookup';
import { convertColumnMetric } from '../types/dbt';
import { type CompiledTable, type Explore } from '../types/explore';
import {
    DimensionType,
    getMinMaxBaseDimensionMetadata,
    MetricType,
    type Metric,
} from '../types/field';
import {
    isPeriodOverPeriodAdditionalMetric,
    type AdditionalMetric,
} from '../types/metricQuery';
import { getItemId } from './item';

type ConvertAdditionalMetricArgs = {
    additionalMetric: AdditionalMetric;
    table: CompiledTable;
};

export const convertAdditionalMetric = ({
    additionalMetric,
    table,
}: ConvertAdditionalMetricArgs): Metric => {
    const metric = convertColumnMetric({
        modelName: table.name,
        dimensionSql: additionalMetric.sql,
        name: additionalMetric.name,
        metric: { ...additionalMetric, filters: undefined },
        tableLabel: table.label,
    });

    const popMetadata = isPeriodOverPeriodAdditionalMetric(additionalMetric)
        ? additionalMetric
        : undefined;



    const baseDimension = additionalMetric.baseDimensionName
        ? table.dimensions[additionalMetric.baseDimensionName]
        : undefined;
    const baseDimensionMetadata = getMinMaxBaseDimensionMetadata(
        additionalMetric.type,
        baseDimension && {
            type: baseDimension.type,
            timeInterval: baseDimension.timeInterval,
        },
    );

    return {
        ...metric,
        ...baseDimensionMetadata,
        ...(additionalMetric.filters && {
            filters: additionalMetric.filters,
        }),
        ...(additionalMetric.formatOptions && {
            formatOptions: additionalMetric.formatOptions,
        }),
        ...(popMetadata ?? {}),
    };
};






export const getCustomMetricType = (type: DimensionType): MetricType[] => {
    switch (type) {
        case DimensionType.STRING:
        case DimensionType.TIMESTAMP:
        case DimensionType.DATE:
            return [
                MetricType.COUNT_DISTINCT,
                MetricType.COUNT,
                MetricType.MIN,
                MetricType.MAX,
            ];
        case DimensionType.NUMBER:
            return [
                MetricType.MIN,
                MetricType.MAX,
                MetricType.SUM,
                MetricType.PERCENTILE,
                MetricType.MEDIAN,
                MetricType.AVERAGE,
                MetricType.COUNT_DISTINCT,
                MetricType.COUNT,
            ];
        case DimensionType.BOOLEAN:
            return [MetricType.COUNT_DISTINCT, MetricType.COUNT];
        default:
            return [];
    }
};







export const mergeDashboardCustomMetrics = (
    registry: AdditionalMetric[],
    fromChart: AdditionalMetric[],
): AdditionalMetric[] => {
    const seenIds = new Set(registry.map(getItemId));
    const additions = fromChart.filter((metric) => {
        if (metric.generationType !== undefined) return false;
        const id = getItemId(metric);
        if (seenIds.has(id)) return false;
        seenIds.add(id);
        return true;
    });

    return additions.length === 0 ? registry : [...registry, ...additions];
};




const dimensionRefExistsInExplore = (
    ref: string,
    explore: Explore,
    owningTable: string,
): boolean => {
    const strippedRef = ref.replace(/^\$\{(.+)\}$/, '$1');
    const [refTable, refName] = strippedRef.includes('.')
        ? strippedRef.split('.')
        : [owningTable, strippedRef];
    return (
        getReferencedDimensionCaseInsensitive(
            refTable,
            refName,
            explore.tables,
        ) !== undefined
    );
};

const isMetricCompatibleWithExplore = (
    metric: AdditionalMetric,
    explore: Explore,
): boolean => {
    const table = explore.tables[metric.table];
    if (!table) return false;


    if (table.metrics[metric.name] || table.dimensions[metric.name]) {
        return false;
    }
    if (
        metric.baseDimensionName &&
        !table.dimensions[metric.baseDimensionName]
    ) {
        return false;
    }
    if (metric.baseMetricName && !table.metrics[metric.baseMetricName]) {
        return false;
    }
    if (
        metric.filters?.some(
            (filter) =>
                !dimensionRefExistsInExplore(
                    filter.target.fieldRef,
                    explore,
                    metric.table,
                ),
        )
    ) {
        return false;
    }
    if (
        metric.distinctKeys?.some(
            (keyRef) =>
                !dimensionRefExistsInExplore(keyRef, explore, metric.table),
        )
    ) {
        return false;
    }
    return true;
};






export const getCompatibleDashboardMetrics = (
    registry: AdditionalMetric[],
    explore: Explore | undefined,
): AdditionalMetric[] => {
    if (!explore) return [];
    return registry.filter((metric) =>
        isMetricCompatibleWithExplore(metric, explore),
    );
};
