// @ts-nocheck
import {
    CustomFormatType,
    DimensionType,
    friendlyName,
    getCustomFormatFromLegacy,
    getItemId,
    getMetrics,
    hasValidFormatExpression,
    isAdditionalMetric,
    isCustomBinDimension,
    isCustomDimension,
    isDimension,
    isMetric,
    isNumericItem,
    MetricType,
    snakeCaseName,
    type AdditionalMetric,
    type CustomDimension,
    type CustomFormat,
    type Dimension,
    type Explore,
    type FilterRule,
    type getFilterableDimensionsFromItemsMap,
    type Metric,
    type MetricFilterRule,
} from '@lightdash/common';
import { v4 as uuidv4 } from 'uuid';
import { type MetricFilterRuleWithFieldId } from '../FilterForm';

export const addFieldRefToFilterRule = (
    filterRule: FilterRule,
    fields: ReturnType<typeof getFilterableDimensionsFromItemsMap>,
): MetricFilterRuleWithFieldId => {
    const field = fields[filterRule.target.fieldId];
    return {
        ...filterRule,
        target: {
            ...filterRule.target,
            fieldRef: `${field.table}.${field.name}`,
        },
    };
};

export const addFieldIdToMetricFilterRule = (
    filterRule: MetricFilterRule,
): MetricFilterRuleWithFieldId => ({
    ...filterRule,
    target: {
        ...filterRule.target,
        fieldId: `${filterRule.target.fieldRef.split('.')[0]}_${
            filterRule.target.fieldRef.split('.')[1]
        }`,
    },
});



export const getFilterRulesFromMetricBaseFilters = (
    metric: Metric,
): MetricFilterRuleWithFieldId[] =>
    (metric.filters ?? []).map((filterRule) => {
        const fieldRef = filterRule.target.fieldRef.includes('.')
            ? filterRule.target.fieldRef
            : `${metric.table}.${filterRule.target.fieldRef}`;
        return addFieldIdToMetricFilterRule({
            ...filterRule,
            id: uuidv4(),
            target: { ...filterRule.target, fieldRef },
        });
    });





export const getFormatFromBaseField = (
    field: Dimension | Metric,
): CustomFormat | undefined => {
    const hasLegacyFormat =
        field.format !== undefined ||
        field.round !== undefined ||
        field.compact !== undefined;

    const base = field.formatOptions
        ? { ...field.formatOptions }
        : hasValidFormatExpression(field)
          ? { type: CustomFormatType.CUSTOM, custom: field.format }
          : hasLegacyFormat || field.separator !== undefined
            ? getCustomFormatFromLegacy({
                  format: field.format,
                  round: field.round,
                  compact: field.compact,
              })
            : undefined;

    if (!base) return undefined;
    if (field.separator && !base.separator) {
        return { ...base, separator: field.separator };
    }
    return base;
};




const VALUE_PRESERVING_METRIC_TYPES = [
    MetricType.SUM,
    MetricType.AVERAGE,
    MetricType.MIN,
    MetricType.MAX,
    MetricType.MEDIAN,
    MetricType.PERCENTILE,
];

export const getInheritedCustomMetricFormat = (
    item: Dimension | AdditionalMetric | CustomDimension | Metric,
    type: MetricType,
    formatOverride?: CustomFormat,
): CustomFormat | undefined => {
    if (isMetric(item)) {
        return formatOverride
            ? { ...formatOverride }
            : getFormatFromBaseField(item);
    }
    if (
        isDimension(item) &&
        isNumericItem(item) &&
        VALUE_PRESERVING_METRIC_TYPES.includes(type)
    ) {
        return formatOverride
            ? { ...formatOverride }
            : getFormatFromBaseField(item);
    }
    return undefined;
};

const getCustomMetricName = (
    table: string,
    label: string,
    dimensionName: string,
) => {

    if (table.length + dimensionName.length + label.length <= 62) {
        return `${dimensionName}_${snakeCaseName(label)}`;
    }


    const maxPartLength = Math.floor((47 - table.length) / 2);

    return `${dimensionName.slice(0, maxPartLength)}_${snakeCaseName(
        label,
    ).slice(0, maxPartLength)}_${new Date().getTime()}`;
};

export const getCustomMetricLabelError = ({
    label,
    item,
    isEditing,
    exploreData,
    additionalMetrics,
}: {
    label: string;
    item: Dimension | AdditionalMetric | CustomDimension | Metric | undefined;
    isEditing: boolean;
    exploreData: Explore | undefined;
    additionalMetrics: AdditionalMetric[] | undefined;
}): string | null => {
    if (!label || !item) return null;

    const metricName = getCustomMetricName(
        item.table,
        label,
        isEditing && isAdditionalMetric(item)
            ? (item.baseDimensionName ?? item.baseMetricName ?? item.name)
            : item.name,
    );

    const metricIds = exploreData ? getMetrics(exploreData).map(getItemId) : [];
    if (
        metricIds.includes(getItemId({ table: item.table, name: metricName }))
    ) {
        return 'Metric with this ID already exists';
    }

    if (isEditing && metricName === item.name) return null;

    return additionalMetrics?.some((metric) => metric.name === metricName)
        ? 'Metric with this label already exists'
        : null;
};

const getCustomMetricDescription = (
    metricType: MetricType,
    label: string,
    tableLabel: string,
    filters: MetricFilterRule[],
) =>
    `${friendlyName(metricType)} of ${label} on the table ${tableLabel} ${
        filters.length > 0
            ? `with filters ${filters
                  .map((filter) => filter.target.fieldRef)
                  .join(', ')}`
            : ''
    }`;

const getTypeOverridesForAdditionalMetric = (
    item: Dimension | AdditionalMetric | CustomDimension | Metric,
    type: MetricType,
): Partial<AdditionalMetric> | undefined => {
    if (type !== MetricType.MIN && type !== MetricType.MAX) return;


    if (isMetric(item)) {
        switch (item.baseDimensionType) {
            case DimensionType.DATE:
                return {
                    formatOptions: {
                        type: CustomFormatType.DATE,
                        timeInterval: item.baseDimensionTimeInterval,
                    },
                };
            case DimensionType.TIMESTAMP:
                return {
                    formatOptions: {
                        type: CustomFormatType.TIMESTAMP,
                        timeInterval: item.baseDimensionTimeInterval,
                    },
                };
            default:
                return;
        }
    }

    if (!isDimension(item)) return;

    switch (item.type) {
        case DimensionType.DATE:
            return {
                formatOptions: {
                    type: CustomFormatType.DATE,
                    timeInterval: item.timeInterval,
                },
            };
        case DimensionType.TIMESTAMP:
            return {
                formatOptions: {
                    type: CustomFormatType.TIMESTAMP,
                    timeInterval: item.timeInterval,
                },
            };
        default:
            return;
    }
};

export const prepareCustomMetricData = ({
    item,
    type,
    customMetricLabel,
    customMetricFiltersWithIds,
    isEditingCustomMetric,
    exploreData,
    percentile: metricPercentile,
    formatOptions,
}: {
    item: Dimension | AdditionalMetric | CustomDimension | Metric;
    type: MetricType;
    customMetricLabel: string;
    customMetricFiltersWithIds: MetricFilterRuleWithFieldId[];
    isEditingCustomMetric: boolean;
    exploreData?: Explore;
    percentile?: number;
    formatOptions?: CustomFormat;
}): AdditionalMetric => {
    if (isCustomBinDimension(item))
        throw new Error('Cannot create custom metric from bin dimension');
    const shouldCopyFormatting = [
        MetricType.PERCENTILE,
        MetricType.MEDIAN,
        MetricType.AVERAGE,
        MetricType.SUM,
        MetricType.MIN,
        MetricType.MAX,
    ].includes(type);

    const compact =
        !isCustomDimension(item) && shouldCopyFormatting && item.compact
            ? { compact: item.compact }
            : {};
    const format =
        !isCustomDimension(item) && shouldCopyFormatting && item.format
            ? { format: item.format }
            : {};

    const defaultRound = type === MetricType.AVERAGE ? { round: 2 } : {};
    const round =
        !isCustomDimension(item) && shouldCopyFormatting && item.round
            ? { round: item.round }
            : defaultRound;

    const percentile =
        type === MetricType.PERCENTILE ? metricPercentile || 50 : undefined;

    const customMetricFilters: MetricFilterRule[] =
        customMetricFiltersWithIds.map(
            ({
                target: { fieldId, ...restTarget },
                ...customMetricFilter
            }) => ({
                ...customMetricFilter,
                target: restTarget,
            }),
        );

    const tableLabel = exploreData?.tables[item.table].label;
    const label = isCustomDimension(item) ? item.name : item.label;
    return {
        table: item.table,
        sql: item.sql,
        type,
        ...format,
        ...round,
        ...compact,
        formatOptions,
        percentile,
        filters: customMetricFilters.length > 0 ? customMetricFilters : [],
        label: customMetricLabel,
        name: getCustomMetricName(
            item.table,
            customMetricLabel,
            isEditingCustomMetric && isAdditionalMetric(item)
                ? (item.baseDimensionName ?? item.baseMetricName ?? item.name)
                : isCustomDimension(item)
                  ? item.id
                  : item.name,
        ),
        ...(isEditingCustomMetric &&
            label &&
            tableLabel && {
                description: getCustomMetricDescription(
                    type,
                    label,
                    tableLabel,
                    customMetricFilters,
                ),
            }),
        ...(!isEditingCustomMetric &&
            (isDimension(item) || isMetric(item)) && {
                description: getCustomMetricDescription(
                    type,
                    item.label,
                    item.tableLabel,
                    customMetricFilters,
                ),
            }),

        ...getTypeOverridesForAdditionalMetric(item, type),
    };
};




export const buildNewAdditionalMetric = (
    args: Omit<
        Parameters<typeof prepareCustomMetricData>[0],
        'isEditingCustomMetric'
    >,
): AdditionalMetric => {
    const data = prepareCustomMetricData({
        ...args,
        isEditingCustomMetric: false,
    });
    const { item } = args;
    if (isMetric(item)) {
        return { uuid: uuidv4(), baseMetricName: item.name, ...data };
    }
    if (isDimension(item)) {
        return { uuid: uuidv4(), baseDimensionName: item.name, ...data };
    }
    return { uuid: uuidv4(), ...data };
};
