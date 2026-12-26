// @ts-nocheck
import dayjs from 'dayjs';
import isNil from 'lodash/isNil';
import moment from 'moment';
import { v4 as uuidv4 } from 'uuid';
import { type AnyType } from '../types/any';
import { DashboardTileTypes, type DashboardTile } from '../types/dashboard';
import { type Explore } from '../types/explore';
import {
    convertFieldRefToFieldId,
    DimensionType,
    isCustomSqlDimension,
    isDimension,
    isFilterableDimension,
    isTableCalculation,
    MetricType,
    TableCalculationType,
    type CompiledField,
    type CustomSqlDimension,
    type DashboardFilterableField,
    type Dimension,
    type Field,
    type FilterableDimension,
    type FilterableField,
    type FilterableItem,
    type ItemsMap,
    type Metric,
    type TableCalculation,
} from '../types/field';
import {
    FilterGroupOperator,
    FilterOperator,
    FilterType,
    isAndFilterGroup,
    isFilterGroup,
    isFilterRule,
    isJoinModelRequiredFilter,
    UnitOfTime,
    type AndFilterGroup,
    type DashboardFieldTarget,
    type DashboardFilterRule,
    type DashboardFilters,
    type DateFilterRule,
    type FieldTarget,
    type FilterDashboardToRule,
    type FilterGroup,
    type FilterGroupItem,
    type FilterRule,
    type Filters,
    type ModelRequiredFilterRule,
    type OrFilterGroup,
    type TimeBasedOverrideMap,
} from '../types/filter';
import { type MetricQuery } from '../types/metricQuery';
import { type ResultColumn } from '../types/results';
import { TimeFrames } from '../types/timeFrames';
import assertUnreachable from './assertUnreachable';
import { getDimensionMapFromTables, getMetricsMapFromTables } from './fields';
import { formatDate, shouldShiftItemTimezone } from './formatting';
import { getItemId, getItemType, isDateItem } from './item';

export const getFilterRulesFromGroup = (
    filterGroup: FilterGroup | undefined,
): FilterRule[] => {
    if (filterGroup) {
        const items: FilterGroupItem[] | undefined = isAndFilterGroup(
            filterGroup,
        )
            ? filterGroup.and
            : filterGroup.or;
        return (items ?? []).reduce<FilterRule[]>(
            (sum, item) =>
                isFilterGroup(item)
                    ? [...sum, ...getFilterRulesFromGroup(item)]
                    : [...sum, item],
            [],
        );
    }
    return [];
};

export const getTotalFilterRules = (filters: Filters): FilterRule[] => [
    ...getFilterRulesFromGroup(filters.dimensions),
    ...getFilterRulesFromGroup(filters.metrics),
    ...getFilterRulesFromGroup(filters.tableCalculations),
];

export type FilterExpression = {
    operator: FilterGroupOperator;
    items: Array<FilterRule | FilterExpression>;
};

export const isFilterExpression = (
    item: FilterRule | FilterExpression,
): item is FilterExpression => 'items' in item;

const getFilterGroupExpression = (
    group: FilterGroup,
    includeRule: (rule: FilterRule) => boolean,
): FilterExpression | undefined => {
    const operator = isAndFilterGroup(group)
        ? FilterGroupOperator.and
        : FilterGroupOperator.or;
    const groupItems = isAndFilterGroup(group) ? group.and : group.or;

    const items = (groupItems ?? []).flatMap<FilterRule | FilterExpression>(
        (item) => {
            if (isFilterGroup(item)) {
                const expression = getFilterGroupExpression(item, includeRule);
                return expression ? [expression] : [];
            }
            return includeRule(item) ? [item] : [];
        },
    );

    return items.length > 0 ? { operator, items } : undefined;
};

export const getFilterExpression = (
    filters: Filters,
    includeRule: (rule: FilterRule) => boolean = () => true,
): FilterExpression | undefined => {
    const groups = [
        filters.dimensions,
        filters.metrics,
        filters.tableCalculations,
    ].flatMap((group) => {
        if (!group) return [];
        const expression = getFilterGroupExpression(group, includeRule);
        return expression ? [expression] : [];
    });

    if (groups.length === 0) return undefined;
    if (groups.length === 1) return groups[0];

    return {
        operator: FilterGroupOperator.and,
        items: groups.flatMap((group) =>
            group.operator === FilterGroupOperator.and ? group.items : [group],
        ),
    };
};

export const countTotalFilterRules = (filters: Filters): number =>
    getTotalFilterRules(filters).length;

export const hasNestedGroups = (filters: Filters): boolean => {
    const hasGroups = (filterGroup: FilterGroup): boolean => {
        const items = isAndFilterGroup(filterGroup)
            ? filterGroup.and
            : filterGroup.or;
        return items.some(isFilterGroup);
    };
    return (
        (!!filters.dimensions && hasGroups(filters.dimensions)) ||
        (!!filters.metrics && hasGroups(filters.metrics)) ||
        (!!filters.tableCalculations && hasGroups(filters.tableCalculations))
    );
};

export const getItemsFromFilterGroup = (
    filterGroup: FilterGroup | undefined,
): FilterGroupItem[] => {
    if (filterGroup) {
        return isAndFilterGroup(filterGroup) ? filterGroup.and : filterGroup.or;
    }
    return [];
};

export const getFilterGroupItemsPropertyName = (
    filterGroup: FilterGroup | undefined,
): 'and' | 'or' => {
    if (filterGroup) {
        return isAndFilterGroup(filterGroup) ? 'and' : 'or';
    }
    return 'and';
};

export const getFilterTypeFromItemType = (
    type: DimensionType | MetricType | TableCalculationType,
): FilterType => {
    switch (type) {
        case DimensionType.STRING:
        case MetricType.STRING:
        case TableCalculationType.STRING:
            return FilterType.STRING;
        case DimensionType.NUMBER:
        case MetricType.NUMBER:
        case MetricType.PERCENTILE:
        case MetricType.MEDIAN:
        case MetricType.AVERAGE:
        case MetricType.COUNT:
        case MetricType.COUNT_DISTINCT:
        case MetricType.SUM:
        case MetricType.SUM_DISTINCT:
        case MetricType.AVERAGE_DISTINCT:
        case MetricType.MIN:
        case MetricType.MAX:
        case MetricType.PERCENT_OF_PREVIOUS:
        case MetricType.PERCENT_OF_TOTAL:
        case MetricType.RUNNING_TOTAL:
        case TableCalculationType.NUMBER:
            return FilterType.NUMBER;
        case DimensionType.TIMESTAMP:
        case MetricType.TIMESTAMP:
        case DimensionType.DATE:
        case MetricType.DATE:
        case TableCalculationType.DATE:
        case TableCalculationType.TIMESTAMP:
            return FilterType.DATE;
        case DimensionType.BOOLEAN:
        case MetricType.BOOLEAN:
        case TableCalculationType.BOOLEAN:
            return FilterType.BOOLEAN;
        default: {
            return assertUnreachable(
                type,
                `No filter type found for field type: ${type}`,
            );
        }
    }
};

export const getFilterTypeFromItem = (item: FilterableField): FilterType => {
    const type = getItemType(item);
    return getFilterTypeFromItemType(type);
};

export const timeframeToUnitOfTime = (timeframe: TimeFrames) => {
    switch (timeframe) {
        case TimeFrames.MILLISECOND:
            return UnitOfTime.milliseconds;
        case TimeFrames.SECOND:
            return UnitOfTime.seconds;
        case TimeFrames.MINUTE:
            return UnitOfTime.minutes;
        case TimeFrames.HOUR:
            return UnitOfTime.hours;
        case TimeFrames.DAY:
            return UnitOfTime.days;
        case TimeFrames.WEEK:
            return UnitOfTime.weeks;
        case TimeFrames.MONTH:
            return UnitOfTime.months;
        case TimeFrames.QUARTER:
            return UnitOfTime.quarters;
        case TimeFrames.YEAR:
            return UnitOfTime.years;
        default:
            return undefined;
    }
};

export const supportsSingleValue = (
    filterType: FilterType,
    filterOperator: FilterOperator,
) =>
    [FilterType.STRING, FilterType.NUMBER].includes(filterType) &&
    [
        FilterOperator.EQUALS,
        FilterOperator.NOT_EQUALS,
        FilterOperator.STARTS_WITH,
        FilterOperator.ENDS_WITH,
        FilterOperator.INCLUDE,
        FilterOperator.NOT_INCLUDE,
    ].includes(filterOperator);

export const isWithValueFilter = (filterOperator: FilterOperator) =>
    filterOperator !== FilterOperator.NULL &&
    filterOperator !== FilterOperator.NOT_NULL &&
    filterOperator !== FilterOperator.IN_PERIOD_TO_DATE;











export const isEmptyDashboardFilterRule = (filter: {
    operator: FilterOperator;
    values?: unknown[] | null;
    disabled?: boolean;
    includeNull?: boolean;
}): boolean =>
    filter.disabled !== true &&
    isWithValueFilter(filter.operator) &&
    filter.operator !== FilterOperator.IN_THE_CURRENT &&
    filter.operator !== FilterOperator.NOT_IN_THE_CURRENT &&
    filter.includeNull !== true &&
    (!Array.isArray(filter.values) || filter.values.length === 0);

export const getFilterRuleWithDefaultValue = <T extends FilterRule>(
    filterType: FilterType,
    field: FilterableField | undefined,
    filterRule: T,
    values?: AnyType[] | null,
    timezone?: string,
): T => {
    const filterRuleDefaults: Partial<FilterRule> = {};

    if (
        ![
            FilterOperator.NULL,
            FilterOperator.NOT_NULL,
            FilterOperator.IN_PERIOD_TO_DATE,
        ].includes(filterRule.operator) &&
        values !== null
    ) {
        switch (filterType) {
            case FilterType.DATE: {
                const value = values ? values[0] : undefined;




                const keepsMultipleDateValues =
                    !!values &&
                    values.length > 1 &&
                    (filterRule.operator === FilterOperator.EQUALS ||
                        filterRule.operator === FilterOperator.NOT_EQUALS);

                const isTimestamp =
                    !field ||
                    (isCustomSqlDimension(field)
                        ? field.dimensionType
                        : field.type) === DimensionType.TIMESTAMP;
                if (
                    filterRule.operator === FilterOperator.IN_THE_PAST ||
                    filterRule.operator === FilterOperator.NOT_IN_THE_PAST ||
                    filterRule.operator === FilterOperator.IN_THE_NEXT ||
                    filterRule.operator === FilterOperator.IN_THE_CURRENT ||
                    filterRule.operator === FilterOperator.NOT_IN_THE_CURRENT
                ) {
                    const numberValue =
                        value === undefined || typeof value !== 'number'
                            ? 1
                            : value;
                    const defaultUnitOfTime =
                        isDimension(field) && field.timeInterval
                            ? timeframeToUnitOfTime(field.timeInterval)
                            : UnitOfTime.days;
                    filterRuleDefaults.values = [numberValue];
                    filterRuleDefaults.settings = {
                        unitOfTime: defaultUnitOfTime,
                        completed: false,
                    } as DateFilterRule['settings'];
                } else if (isTimestamp) {

                    const toTimestampValue = (rawValue: AnyType) =>
                        rawValue !== undefined && typeof rawValue !== 'number'
                            ? dayjs(rawValue).format()
                            : dayjs().format();

                    filterRuleDefaults.values = keepsMultipleDateValues
                        ? (values ?? []).map(toTimestampValue)
                        : [toTimestampValue(value)];
                } else {
                    const fieldTimeInterval =
                        isDimension(field) && field.timeInterval
                            ? field.timeInterval
                            : undefined;




                    const effectiveZone = shouldShiftItemTimezone(field)
                        ? timezone || 'UTC'
                        : 'UTC';

                    const toDateValue = (rawValue: AnyType) => {
                        const valueIsDate =
                            rawValue !== undefined &&
                            typeof rawValue !== 'number';

                        if (valueIsDate) {
                            return formatDate(
                                moment
                                    .utc(rawValue)
                                    .tz(effectiveZone)
                                    .format('YYYY-MM-DD'),

                                fieldTimeInterval === TimeFrames.QUARTER
                                    ? undefined
                                    : fieldTimeInterval,
                                false,
                            );
                        }

                        const defaultTimeIntervalValues: Record<
                            string,
                            moment.Moment
                        > = {
                            [TimeFrames.DAY]: moment(),
                            [TimeFrames.WEEK]: moment().startOf('week'),
                            [TimeFrames.QUARTER]: moment().startOf('quarter'),
                            [TimeFrames.MONTH]: moment().startOf('month'),
                            [TimeFrames.YEAR]: moment().startOf('year'),
                        };

                        const defaultDate =
                            fieldTimeInterval &&
                            defaultTimeIntervalValues[fieldTimeInterval]
                                ? defaultTimeIntervalValues[fieldTimeInterval]
                                : moment();

                        return formatDate(defaultDate, undefined, false);
                    };

                    filterRuleDefaults.values = keepsMultipleDateValues
                        ? (values ?? []).map(toDateValue)
                        : [toDateValue(value)];
                }
                break;
            }
            case FilterType.BOOLEAN: {


                filterRuleDefaults.values = values !== undefined ? values : [];
                break;
            }
            default:
                break;
        }
    }
    if (filterRule.operator === FilterOperator.IN_PERIOD_TO_DATE) {
        filterRuleDefaults.settings = {
            unitOfTime: UnitOfTime.years,
            completed: false,
        } as DateFilterRule['settings'];
    }
    return {
        ...filterRule,
        values: values !== undefined && values !== null ? values : [],
        settings: undefined,
        ...filterRuleDefaults,
    };
};

export const getFilterRuleFromFieldWithDefaultValue = <T extends FilterRule>(
    field: FilterableField,
    filterRule: T,
    values?: AnyType[] | null,
    timezone?: string,
): T =>
    getFilterRuleWithDefaultValue(
        getFilterTypeFromItem(field),
        field,
        filterRule,
        values,
        timezone,
    );


export type QuickFilterOperator =
    | FilterOperator.EQUALS
    | FilterOperator.NOT_EQUALS;

export const createFilterRuleFromField = (
    field: FilterableField,
    value?: AnyType,
    timezone?: string,
    operator: QuickFilterOperator = FilterOperator.EQUALS,
): FilterRule => {
    const isExclude = operator === FilterOperator.NOT_EQUALS;
    let ruleOperator: FilterOperator = operator;
    if (value === null) {
        ruleOperator = isExclude
            ? FilterOperator.NOT_NULL
            : FilterOperator.NULL;
    }
    return getFilterRuleFromFieldWithDefaultValue(
        field,
        {
            id: uuidv4(),
            target: {
                fieldId: getItemId(field),
            },
            operator: ruleOperator,
        },

        isNil(value) ? [] : [value],
        timezone,
    );
};

export const matchFieldExact = (a: Field) => (b: Field) =>
    a.type === b.type && a.name === b.name && a.table === b.table;


const matchDashboardFilterableField = (a: Field) => (b: Field) =>
    matchFieldExact(a)(b) &&
    a.label === b.label &&
    a.tableLabel === b.tableLabel;

export const getDashboardFilterableFieldKey = (field: Field): string =>
    `${getItemId(field)}::${field.tableLabel}::${field.label}`;


export const getDashboardFilterField = <T extends ItemsMap[string]>(
    itemsMap: Record<string, T>,
    rule: {
        target: FieldTarget;
        tileTargets?: DashboardFilterRule['tileTargets'];
    },
    fieldsByTile?: Record<string, DashboardFilterableField[]>,
): T | DashboardFilterableField | undefined => {
    for (const [tileUuid, target] of Object.entries(rule.tileTargets ?? {})) {
        if (target && target.fieldId === rule.target.fieldId) {
            const field = fieldsByTile?.[tileUuid]?.find(
                (candidate) => getItemId(candidate) === target.fieldId,
            );
            if (field) return field;
        }
    }
    return itemsMap[rule.target.fieldId];
};

export const matchFieldByTypeAndName = (a: Field) => (b: Field) =>
    a.type === b.type && a.name === b.name;

export const matchFieldByType = (a: Field) => (b: Field) => a.type === b.type;

export const isTileFilterable = (tile: DashboardTile) =>
    ![
        DashboardTileTypes.MARKDOWN,
        DashboardTileTypes.LOOM,
        DashboardTileTypes.DATA_APP,
    ].includes(tile.type);

const isChartTile = (tile: Pick<DashboardTile, 'type'>): boolean =>
    tile.type === DashboardTileTypes.SAVED_CHART ||
    tile.type === DashboardTileTypes.SQL_CHART;









export const excludeTilesFromTabScopedFilters = (
    dashboardFilters: DashboardFilters,
    newTiles: Array<Pick<DashboardTile, 'uuid' | 'type' | 'tabUuid'>>,
    existingTiles: Array<Pick<DashboardTile, 'uuid' | 'type' | 'tabUuid'>>,
): DashboardFilters => {
    const newChartTiles = newTiles.filter(
        (tile) => isChartTile(tile) && tile.tabUuid,
    );
    if (newChartTiles.length === 0) return dashboardFilters;

    const existingChartTileUuidsByTab = existingTiles
        .filter((tile) => isChartTile(tile) && tile.tabUuid)
        .reduce<Record<string, string[]>>((acc, tile) => {
            acc[tile.tabUuid!] = [...(acc[tile.tabUuid!] ?? []), tile.uuid];
            return acc;
        }, {});

    let hasChanges = false;
    const excludeFromRules = (rules: DashboardFilterRule[]) =>
        rules.map((rule) => {
            const excludedTiles = newChartTiles.filter((tile) => {
                const tabTileUuids =
                    existingChartTileUuidsByTab[tile.tabUuid!] ?? [];
                return (
                    tabTileUuids.length > 0 &&
                    tabTileUuids.every(
                        (uuid) => rule.tileTargets?.[uuid] === false,
                    )
                );
            });
            if (excludedTiles.length === 0) return rule;
            hasChanges = true;
            return {
                ...rule,
                tileTargets: {
                    ...rule.tileTargets,
                    ...Object.fromEntries(
                        excludedTiles.map((tile) => [
                            tile.uuid,
                            false as const,
                        ]),
                    ),
                },
            };
        });

    const next: DashboardFilters = {
        dimensions: excludeFromRules(dashboardFilters.dimensions),
        metrics: excludeFromRules(dashboardFilters.metrics),
        tableCalculations: excludeFromRules(dashboardFilters.tableCalculations),
    };
    return hasChanges ? next : dashboardFilters;
};

const getDefaultTileTargets = (
    field: FilterableDimension | Metric | Field,
    availableTileFilters: Record<
        string,
        (FilterableDimension | Metric)[] | undefined
    >,
) =>
    Object.entries(availableTileFilters).reduce<
        Record<string, DashboardFieldTarget>
    >((acc, [tileUuid, availableFilters]) => {
        if (!availableFilters) return acc;

        const filterableField = availableFilters.find(
            matchDashboardFilterableField(field),
        );
        if (!filterableField) return acc;

        return {
            ...acc,
            [tileUuid]: {
                fieldId: getItemId(filterableField),
                tableName: filterableField.table,
            },
        };
    }, {});


const getRelabelledTileExclusions = (
    field: FilterableDimension | Metric | Field,
    availableTileFilters: Record<
        string,
        (FilterableDimension | Metric)[] | undefined
    >,
) =>
    Object.entries(availableTileFilters).reduce<Record<string, false>>(
        (acc, [tileUuid, availableFilters]) => {
            if (!availableFilters) return acc;
            const sameQueryField = availableFilters.some(
                matchFieldExact(field),
            );
            const sameLabels = availableFilters.some(
                matchDashboardFilterableField(field),
            );
            return sameQueryField && !sameLabels
                ? { ...acc, [tileUuid]: false }
                : acc;
        },
        {},
    );

export const applyDefaultTileTargets = (
    filterRule: DashboardFilterRule<
        FilterOperator,
        DashboardFieldTarget,
        AnyType,
        AnyType
    >,
    field: FilterableDimension | Metric,
    availableTileFilters: Record<
        string,
        (FilterableDimension | Metric)[] | undefined
    >,
) => {
    if (!filterRule.tileTargets) {
        return {
            ...filterRule,
            tileTargets: getDefaultTileTargets(field, availableTileFilters),
        };
    }
    return filterRule;
};

export const createDashboardFilterRuleFromField = ({
    field,
    availableTileFilters,
    isTemporary,
    value,
}: {
    field:
        | Exclude<FilterableItem, TableCalculation | CustomSqlDimension>
        | CompiledField;
    availableTileFilters: Record<
        string,
        (FilterableDimension | Metric)[] | undefined
    >;
    isTemporary: boolean;
    value?: unknown;
}): FilterDashboardToRule =>
    getFilterRuleFromFieldWithDefaultValue(
        field,
        {
            id: uuidv4(),
            operator:
                value === null ? FilterOperator.NULL : FilterOperator.EQUALS,
            target: {
                fieldId: getItemId(field),
                tableName: field.table,
                fieldName: field.name,
            },
            tileTargets: {
                ...getRelabelledTileExclusions(field, availableTileFilters),
                ...getDefaultTileTargets(field, availableTileFilters),
            },
            disabled: !isTemporary,
            label: undefined,
        },
        !isNil(value) ? [value] : null,
    );

const getDefaultTileSqlTargets = (
    column: ResultColumn,
    availableTileColumns: Record<string, ResultColumn[] | undefined>,
) =>
    Object.entries(availableTileColumns).reduce<
        Record<string, DashboardFieldTarget>
    >((acc, [tileUuid, availableColumns]) => {
        if (!availableColumns) return acc;

        const filterableField = availableColumns.find(
            (target) => target.reference === column.reference,
        );
        if (!filterableField) return acc;

        return {
            ...acc,
            [tileUuid]: {
                fieldId: filterableField.reference,
                tableName: `sql_chart`,
                isSqlColumn: true,
                fallbackType: filterableField.type,
            },
        };
    }, {});

export const createDashboardFilterRuleFromSqlColumn = ({
    column,
    availableTileColumns,
    isTemporary,
    value,
}: {
    column: ResultColumn;
    availableTileColumns: Record<string, ResultColumn[]>;
    isTemporary: boolean;
    value?: unknown;
}): DashboardFilterRule =>
    getFilterRuleWithDefaultValue(
        getFilterTypeFromItemType(column.type),
        undefined,
        {
            id: uuidv4(),
            operator:
                value === null ? FilterOperator.NULL : FilterOperator.EQUALS,
            target: {
                fieldId: column.reference,
                tableName: 'sql_chart',
                isSqlColumn: true,
                fallbackType: column.type,
            },
            tileTargets: getDefaultTileSqlTargets(column, availableTileColumns),
            disabled: !isTemporary,
            label: undefined,
        },
        !isNil(value) ? [value] : null,
    );

type AddFilterRuleArgs = {
    filters: Filters;
    field: FilterableField;

    targetFieldId?: string;
    value?: AnyType;
    timezone?: string;
    operator?: QuickFilterOperator;
};

export const addFilterRule = ({
    filters,
    field,
    targetFieldId,
    value,
    timezone,
    operator,
}: AddFilterRuleArgs): Filters => {
    const groupKey = ((f: AnyType) => {
        if (isDimension(f) || isCustomSqlDimension(f)) {
            return 'dimensions';
        }
        if (isTableCalculation(f)) {
            return 'tableCalculations';
        }
        return 'metrics';
    })(field);
    const group = filters[groupKey];
    const createdRule = createFilterRuleFromField(
        field,
        value,
        timezone,
        operator,
    );
    const rule = targetFieldId
        ? {
              ...createdRule,
              target: {
                  ...createdRule.target,
                  fieldId: targetFieldId,
              },
          }
        : createdRule;
    return {
        ...filters,
        [groupKey]: {
            id: uuidv4(),
            ...group,
            [getFilterGroupItemsPropertyName(group)]: [
                ...getItemsFromFilterGroup(group),
                rule,
            ],
        },
    };
};






const flattenSameFilterGroupType = (filterGroup: FilterGroup): FilterGroup => {
    const items = getItemsFromFilterGroup(filterGroup);

    return {
        id: filterGroup.id,
        [getFilterGroupItemsPropertyName(filterGroup)]: items.reduce<
            FilterGroupItem[]
        >((acc, item) => {
            if (isFilterGroup(item)) {
                const flatGroup = flattenSameFilterGroupType(item);


                if (
                    getFilterGroupItemsPropertyName(flatGroup) ===
                    getFilterGroupItemsPropertyName(filterGroup)
                ) {
                    return [...acc, ...getItemsFromFilterGroup(flatGroup)];
                }


                return [...acc, flatGroup];
            }

            return [...acc, item];
        }, []),
    } as FilterGroup;
};







export const isDimensionValueInvalidDate = (
    item: FilterableField,
    value: AnyType,
) => isDateItem(item) && value.raw === 'Invalid Date';







export const getFiltersFromGroup = (
    filterGroup: FilterGroup,
    fields: ItemsMap[string][],
): Filters => {
    const flatFilterGroup = flattenSameFilterGroupType(filterGroup);
    const items = getItemsFromFilterGroup(flatFilterGroup);

    return items.reduce<Filters>((accumulator, item) => {
        if (isFilterRule(item)) {

            const fieldInRule = fields.find(
                (field) => getItemId(field) === item.target.fieldId,
            );



            if (fieldInRule) {
                if (
                    isDimension(fieldInRule) ||
                    isCustomSqlDimension(fieldInRule)
                ) {
                    accumulator.dimensions = {
                        id: uuidv4(),
                        ...accumulator.dimensions,
                        [getFilterGroupItemsPropertyName(flatFilterGroup)]: [
                            ...getItemsFromFilterGroup(accumulator.dimensions),
                            item,
                        ],
                    } as FilterGroup;
                } else if (isTableCalculation(fieldInRule)) {
                    accumulator.tableCalculations = {
                        id: uuidv4(),
                        ...accumulator.tableCalculations,
                        [getFilterGroupItemsPropertyName(flatFilterGroup)]: [
                            ...getItemsFromFilterGroup(
                                accumulator.tableCalculations,
                            ),
                            item,
                        ],
                    } as FilterGroup;
                } else {
                    accumulator.metrics = {
                        id: uuidv4(),
                        ...accumulator.metrics,
                        [getFilterGroupItemsPropertyName(flatFilterGroup)]: [
                            ...getItemsFromFilterGroup(accumulator.metrics),
                            item,
                        ],
                    } as FilterGroup;
                }
            }
        }

        if (isFilterGroup(item)) {


            const filters = getFiltersFromGroup(item, fields);

            if (filters.dimensions) {
                accumulator.dimensions = {
                    id: uuidv4(),
                    ...accumulator.dimensions,
                    [getFilterGroupItemsPropertyName(flatFilterGroup)]: [
                        ...getItemsFromFilterGroup(accumulator.dimensions),



                        { ...filters.dimensions, id: item.id },
                    ],
                } as FilterGroup;
            }

            if (filters.metrics) {
                accumulator.metrics = {
                    id: uuidv4(),
                    ...accumulator.metrics,
                    [getFilterGroupItemsPropertyName(flatFilterGroup)]: [
                        ...getItemsFromFilterGroup(accumulator.metrics),
                        { ...filters.metrics, id: item.id },
                    ],
                } as FilterGroup;
            }

            if (filters.tableCalculations) {
                accumulator.tableCalculations = {
                    id: uuidv4(),
                    ...accumulator.tableCalculations,
                    [getFilterGroupItemsPropertyName(flatFilterGroup)]: [
                        ...getItemsFromFilterGroup(
                            accumulator.tableCalculations,
                        ),
                        { ...filters.tableCalculations, id: item.id },
                    ],
                } as FilterGroup;
            }
        }

        return accumulator;
    }, {} as Filters);
};

export const deleteFilterRuleFromGroup = (
    filterGroup: FilterGroup,
    id: string,
) => {
    const items = getItemsFromFilterGroup(filterGroup);


    if (items.some((rule) => rule.id === id)) {
        return {
            id: filterGroup.id,
            [getFilterGroupItemsPropertyName(filterGroup)]: items.filter(
                (rule) => rule.id !== id,
            ),
        } as FilterGroup;
    }

    const groupGroups = items.filter(isFilterGroup);
    const groupItems = items.filter(isFilterRule);


    const newGroups: FilterGroup[] = groupGroups.map((group) =>
        deleteFilterRuleFromGroup(group, id),
    );

    return {
        id: filterGroup.id,
        [getFilterGroupItemsPropertyName(filterGroup)]: [
            ...groupItems,
            ...newGroups,
        ],
    } as FilterGroup;
};

export const getDashboardFilterRulesForTile = (
    tileUuid: string,
    rules: DashboardFilterRule[],
    needsExplicitTileOverride: boolean = false,
): DashboardFilterRule[] =>
    rules

        .filter((rule) => !rule.disabled && !isEmptyDashboardFilterRule(rule))
        .map((filter) => {
            const tileConfig = filter.tileTargets?.[tileUuid];


            if (tileConfig === false) {
                return null;
            }



            if (tileConfig === undefined) {

                if (needsExplicitTileOverride) {
                    return null;
                }
                return filter;
            }

            return {
                ...filter,
                ...(tileConfig.fieldId !== filter.target.fieldId && {
                    settings: {
                        ...filter.settings,
                        sourceTarget:
                            filter.settings?.sourceTarget ?? filter.target,
                    },
                }),
                target: tileConfig,
            };
        })
        .filter((f): f is DashboardFilterRule => f !== null);

export const getTabUuidsForFilterRules = (
    dashboardTiles: DashboardTile[] | undefined,
    filters: DashboardFilters,
    filterableFieldsByTileUuid:
        | Record<string, FilterableDimension[]>
        | undefined,
): Record<string, string[]> => {
    if (!dashboardTiles) return {};
    return dashboardTiles.reduce<Record<string, string[]>>((acc, tile) => {
        if (!tile.tabUuid || !isTileFilterable(tile)) {
            return acc;
        }

        const filterIdsForTile = getDashboardFilterRulesForTile(
            tile.uuid,
            filters.dimensions,
        )
            .filter((filterRule) => {
                const tileConfig = filterRule.tileTargets?.[tile.uuid];

                if (tileConfig === undefined && filterableFieldsByTileUuid) {
                    return filterableFieldsByTileUuid[tile.uuid]?.some(
                        (f) => getItemId(f) === filterRule.target.fieldId,
                    );
                }

                return !!tileConfig;
            })
            .map((tileFilter) => tileFilter.id);


        filterIdsForTile.forEach((filterId) => {
            if (!acc[filterId]) {
                acc[filterId] = [];
            }
            if (tile.tabUuid && !acc[filterId].includes(tile.tabUuid)) {
                acc[filterId].push(tile.tabUuid);
            }
        });
        return acc;
    }, {});
};

export const getDashboardFilterRulesForTileAndReferences = (
    tileUuid: string,
    references: string[],
    rules: DashboardFilterRule[],
): DashboardFilterRule[] =>
    getDashboardFilterRulesForTile(tileUuid, rules, true).filter(
        (f) => f.target.isSqlColumn && references.includes(f.target.fieldId),
    );
















export const getDashboardFilterRulesForTables = (
    availableFieldIds: string[],
    rules: DashboardFilterRule[],
): DashboardFilterRule[] =>
    rules.filter(
        (f) =>


            availableFieldIds.includes(f.target.fieldId) &&
            !isEmptyDashboardFilterRule(f),
    );

export const getDashboardFilterRulesForTileAndTables = (
    tileUuid: string,
    availableFieldIds: string[],
    rules: DashboardFilterRule[],
): DashboardFilterRule[] =>
    getDashboardFilterRulesForTables(
        availableFieldIds,
        getDashboardFilterRulesForTile(tileUuid, rules),
    );

export const getDashboardFiltersForTileAndTables = (
    tileUuid: string,
    availableFieldIds: string[],
    dashboardFilters: DashboardFilters,
): DashboardFilters => ({
    dimensions: getDashboardFilterRulesForTileAndTables(
        tileUuid,
        availableFieldIds,
        dashboardFilters.dimensions,
    ),
    metrics: getDashboardFilterRulesForTileAndTables(
        tileUuid,
        availableFieldIds,
        dashboardFilters.metrics,
    ),
    tableCalculations: getDashboardFilterRulesForTileAndTables(
        tileUuid,
        availableFieldIds,
        dashboardFilters.tableCalculations,
    ),
});

export const getDashboardFiltersForTile = (
    tileUuid: string,
    dashboardFilters: DashboardFilters,
    dashboardTemporaryFilters?: DashboardFilters,
): DashboardFilters => ({
    dimensions: getDashboardFilterRulesForTile(tileUuid, [
        ...dashboardFilters.dimensions,
        ...(dashboardTemporaryFilters?.dimensions ?? []),
    ]),
    metrics: getDashboardFilterRulesForTile(tileUuid, [
        ...dashboardFilters.metrics,
        ...(dashboardTemporaryFilters?.metrics ?? []),
    ]),
    tableCalculations: getDashboardFilterRulesForTile(tileUuid, [
        ...dashboardFilters.tableCalculations,
        ...(dashboardTemporaryFilters?.tableCalculations ?? []),
    ]),
});



export const isFilterLockedOnTab = (
    rule: Pick<DashboardFilterRule, 'lockedTabUuids'>,
    tabUuid: string | undefined,
    hasTabs: boolean,
): boolean => {
    if (!rule.lockedTabUuids || rule.lockedTabUuids.length === 0) return false;
    if (!hasTabs) return true;
    if (!tabUuid) return false;
    return rule.lockedTabUuids.includes(tabUuid);
};

const buildLockedTargetKeysForTab = (
    rules: DashboardFilterRule[],
    tabUuid: string | undefined,
    hasTabs: boolean,
): Set<string> => {
    const keys = new Set<string>();
    rules.forEach((rule) => {
        if (isFilterLockedOnTab(rule, tabUuid, hasTabs)) {
            keys.add(`${rule.target.tableName}::${rule.target.fieldId}`);
        }
    });
    return keys;
};

const dropRulesTargetingLockedFields = (
    overrideRules: DashboardFilterRule[],
    lockedKeys: Set<string>,
): { kept: DashboardFilterRule[]; droppedCount: number } => {
    if (lockedKeys.size === 0) {
        return { kept: overrideRules, droppedCount: 0 };
    }
    let droppedCount = 0;
    const kept = overrideRules.filter((rule) => {
        const key = `${rule.target.tableName}::${rule.target.fieldId}`;
        if (lockedKeys.has(key)) {
            droppedCount += 1;
            return false;
        }
        return true;
    });
    return { kept, droppedCount };
};

export type StripOverridesForLockedFiltersResult = {
    filters: DashboardFilters;
    droppedCount: number;
};







export const stripOverridesForLockedFiltersOnTab = (
    saved: DashboardFilters,
    overrides: DashboardFilters,
    tabUuid: string | undefined,
    hasTabs: boolean,
): StripOverridesForLockedFiltersResult => {
    const dimensions = dropRulesTargetingLockedFields(
        overrides.dimensions,
        buildLockedTargetKeysForTab(saved.dimensions, tabUuid, hasTabs),
    );
    const metrics = dropRulesTargetingLockedFields(
        overrides.metrics,
        buildLockedTargetKeysForTab(saved.metrics, tabUuid, hasTabs),
    );
    const tableCalculations = dropRulesTargetingLockedFields(
        overrides.tableCalculations,
        buildLockedTargetKeysForTab(saved.tableCalculations, tabUuid, hasTabs),
    );
    return {
        filters: {
            dimensions: dimensions.kept,
            metrics: metrics.kept,
            tableCalculations: tableCalculations.kept,
        },
        droppedCount:
            dimensions.droppedCount +
            metrics.droppedCount +
            tableCalculations.droppedCount,
    };
};

const combineFilterGroups = (
    a: FilterGroup | undefined,
    b: FilterGroup | undefined,
): FilterGroup => ({
    id: uuidv4(),
    and: [a, b].filter((f): f is FilterGroup => !!f),
});

export const addFiltersToMetricQuery = (
    metricQuery: MetricQuery,
    filters: Filters,
): MetricQuery => ({
    ...metricQuery,
    filters: {
        dimensions: combineFilterGroups(
            metricQuery.filters?.dimensions,
            filters.dimensions,
        ),
        metrics: combineFilterGroups(
            metricQuery.filters?.metrics,
            filters.metrics,
        ),
        tableCalculations: combineFilterGroups(
            metricQuery.filters?.tableCalculations,
            filters.tableCalculations,
        ),
    },
});






const getChartFilterRuleOverrideMatches = (
    savedRules: FilterRule[],
    overrides: FilterRule[],
): {
    overrideBySavedRuleId: Map<string, FilterRule>;
    appliedIds: Set<string>;
} => {
    const savedIds = new Set(savedRules.map((rule) => rule.id));
    const appliedIds = new Set<string>();
    const overrideBySavedRuleId = new Map<string, FilterRule>();
    savedRules.forEach((savedRule) => {
        const override =
            overrides.find((candidate) => candidate.id === savedRule.id) ??
            overrides.find(
                (candidate) =>
                    !savedIds.has(candidate.id) &&
                    !appliedIds.has(candidate.id) &&
                    candidate.target.fieldId === savedRule.target.fieldId,
            );
        if (override) {
            appliedIds.add(override.id);
            overrideBySavedRuleId.set(savedRule.id, override);
        }
    });
    return { overrideBySavedRuleId, appliedIds };
};

const replaceOverriddenRules = (
    group: FilterGroup,
    overrideBySavedRuleId: Map<string, FilterRule>,
): FilterGroup => {
    const items = getItemsFromFilterGroup(group).map(
        (item): FilterGroupItem => {
            if (isFilterGroup(item)) {
                return replaceOverriddenRules(item, overrideBySavedRuleId);
            }
            const override = overrideBySavedRuleId.get(item.id);
            if (!override) return item;


            return {
                ...override,
                id: item.id,
                target: item.target,
                required: item.required,
            };
        },
    );
    return isAndFilterGroup(group)
        ? { id: group.id, and: items }
        : { id: group.id, or: items };
};


const pruneFilterGroup = (
    group: FilterGroup,
    keep: (rule: FilterRule) => boolean,
): FilterGroup | undefined => {
    const items = getItemsFromFilterGroup(group).reduce<FilterGroupItem[]>(
        (acc, item) => {
            if (isFilterGroup(item)) {
                const pruned = pruneFilterGroup(item, keep);
                return pruned ? [...acc, pruned] : acc;
            }
            return keep(item)
                ? [...acc, { ...item, required: undefined }]
                : acc;
        },
        [],
    );
    if (items.length === 0) return undefined;
    return isAndFilterGroup(group)
        ? { id: group.id, and: items }
        : { id: group.id, or: items };
};








export const applyChartFilterOverridesToFilterGroup = (
    savedGroup: FilterGroup | undefined,
    overrideGroup: FilterGroup | undefined,
): FilterGroup | undefined => {
    if (!overrideGroup) return savedGroup;
    const { overrideBySavedRuleId, appliedIds } =
        getChartFilterRuleOverrideMatches(
            getFilterRulesFromGroup(savedGroup),
            getFilterRulesFromGroup(overrideGroup),
        );
    const replaced = savedGroup
        ? replaceOverriddenRules(savedGroup, overrideBySavedRuleId)
        : undefined;
    const appended = pruneFilterGroup(
        overrideGroup,
        (rule) => !appliedIds.has(rule.id),
    );
    if (!appended) return replaced;
    return combineFilterGroups(replaced, appended);
};






export const doChartFilterOverridesReplaceSavedRules = (
    savedFilters: Filters,
    overrides: Filters,
): boolean =>
    (['dimensions', 'metrics', 'tableCalculations'] as const).some(
        (section) =>
            getChartFilterRuleOverrideMatches(
                getFilterRulesFromGroup(savedFilters[section]),
                getFilterRulesFromGroup(overrides[section]),
            ).appliedIds.size > 0,
    );

export const applyChartFilterOverrides = (
    savedFilters: Filters,
    overrides: Filters,
): Filters => ({
    dimensions: applyChartFilterOverridesToFilterGroup(
        savedFilters.dimensions,
        overrides.dimensions,
    ),
    metrics: applyChartFilterOverridesToFilterGroup(
        savedFilters.metrics,
        overrides.metrics,
    ),
    tableCalculations: applyChartFilterOverridesToFilterGroup(
        savedFilters.tableCalculations,
        overrides.tableCalculations,
    ),
});

export const applyChartFilterOverridesToMetricQuery = (
    metricQuery: MetricQuery,
    overrides: Filters,
): MetricQuery => ({
    ...metricQuery,
    filters: applyChartFilterOverrides(metricQuery.filters, overrides),
});

















const doesDashboardFilterOverrideChartFilter = (
    chartFilter: FilterRule,
    dashboardFilter: FilterRule,
    timeBasedOverrideMap: TimeBasedOverrideMap | undefined,
): boolean => {
    const overrideData = timeBasedOverrideMap?.[dashboardFilter.id];

    return (
        overrideData?.fieldsToChange.includes(chartFilter.target.fieldId) ||
        dashboardFilter.target.fieldId === chartFilter.target.fieldId
    );
};

const findAndOverrideChartFilter = (
    item: FilterGroupItem,
    filterRulesList: FilterRule[],
    timeBasedOverrideMap: TimeBasedOverrideMap | undefined,
): FilterGroupItem => {
    const overridingDashboardFilter = isFilterRule(item)
        ? filterRulesList.find((dashboardFilter) =>
              doesDashboardFilterOverrideChartFilter(
                  item,
                  dashboardFilter,
                  timeBasedOverrideMap,
              ),
          )
        : undefined;

    return overridingDashboardFilter
        ? {
              ...item,
              target: {
                  fieldId: overridingDashboardFilter.target.fieldId,
              },
              id: overridingDashboardFilter.id,
              values: overridingDashboardFilter.values,
              ...(overridingDashboardFilter.settings && {
                  settings: overridingDashboardFilter.settings,
              }),
              operator: overridingDashboardFilter.operator,
          }
        : item;
};

export const overrideChartFilter = (
    filterGroup: AndFilterGroup | OrFilterGroup,
    filterRules: FilterRule[],
    timeBasedOverrideMap: TimeBasedOverrideMap | undefined,
): FilterGroup =>
    isAndFilterGroup(filterGroup)
        ? {
              id: filterGroup.id,
              and: filterGroup.and.map((item) =>
                  findAndOverrideChartFilter(
                      item,
                      filterRules,
                      timeBasedOverrideMap,
                  ),
              ),
          }
        : {
              id: filterGroup.id,
              or: filterGroup.or.map((item) =>
                  findAndOverrideChartFilter(
                      item,
                      filterRules,
                      timeBasedOverrideMap,
                  ),
              ),
          };

const getDeduplicatedFilterRules = (
    filterRules: FilterRule[],
    filterGroup?: FilterGroup,
): FilterRule[] => {
    const groupFilterRules = getFilterRulesFromGroup(filterGroup);
    return filterRules.filter(
        (rule) =>
            !groupFilterRules.some((groupRule) => groupRule.id === rule.id),
    );
};








export const overrideFilterGroupWithFilterRules = (
    filterGroup: FilterGroup | undefined,
    filterRules: FilterRule[],
    timeBasedOverrideMap: TimeBasedOverrideMap | undefined,
): FilterGroup => {
    if (!filterGroup) {
        return {
            id: uuidv4(),
            and: filterRules,
        };
    }

    const overriddenGroup = overrideChartFilter(
        filterGroup,
        filterRules,
        timeBasedOverrideMap,
    );


    const deduplicatedRules = getDeduplicatedFilterRules(
        filterRules,
        overriddenGroup,
    );



    const overridenGroupItems = isAndFilterGroup(overriddenGroup)
        ? overriddenGroup.and
        : [overriddenGroup];

    return {
        id: uuidv4(),
        and: [...overridenGroupItems, ...deduplicatedRules],
    };
};

const convertDashboardFilterRuleToFilterRule = (
    dashboardFilterRule: DashboardFilterRule,
): FilterRule => ({
    id: dashboardFilterRule.id,
    target: {

        fieldId: dashboardFilterRule.target.fieldId,
    },
    operator: dashboardFilterRule.operator,
    values: dashboardFilterRule.values,
    ...(dashboardFilterRule.settings && {
        settings: dashboardFilterRule.settings,
    }),
    ...(dashboardFilterRule.disabled && {
        disabled: dashboardFilterRule.disabled,
    }),
});

const getFieldIdWithoutTable = (fieldId: string, tableName: string) =>
    fieldId.replace(`${tableName}_`, '');

const getBaseTimeDimensionName = (
    timeDimension: Dimension,
): string | undefined => {
    if (timeDimension.isIntervalBase) return timeDimension.name;
    return timeDimension.timeIntervalBaseDimensionName;
};








export const trackWhichTimeBasedMetricFiltersToOverride = (
    metricQueryDimensionFilters: FilterGroup | undefined,
    dashboardFilterRule: DashboardFilterRule,
    explore?: Explore,
): {
    filter: DashboardFilterRule;
    overrideData?: {
        baseTimeDimensionName: string;
        fieldsToChange: string[];
    };
} => {
    if (!explore) return { filter: dashboardFilterRule };

    const baseDimension =
        explore.tables[dashboardFilterRule.target.tableName]?.dimensions[
            getFieldIdWithoutTable(
                dashboardFilterRule.target.fieldId,
                dashboardFilterRule.target.tableName,
            )
        ];

    const baseTimeDimensionName = baseDimension
        ? getBaseTimeDimensionName(baseDimension)
        : undefined;

    if (!baseTimeDimensionName) {
        return { filter: dashboardFilterRule };
    }

    const traverseFilterGroup = (
        filterGroup: FilterGroup | undefined,
    ): string[] => {
        if (!filterGroup) return [];

        return getItemsFromFilterGroup(filterGroup).reduce<string[]>(
            (acc, item) => {
                if (isFilterGroup(item)) {
                    return [...acc, ...traverseFilterGroup(item)];
                }

                if (isFilterRule(item)) {
                    const itemFieldId = getFieldIdWithoutTable(
                        item.target.fieldId,
                        dashboardFilterRule.target.tableName,
                    );
                    const itemDimension =
                        explore.tables[dashboardFilterRule.target.tableName]
                            ?.dimensions[itemFieldId];

                    const isTimeOrDateDimension =
                        itemDimension !== undefined &&
                        getBaseTimeDimensionName(itemDimension) ===
                            baseTimeDimensionName;

                    if (isTimeOrDateDimension) {
                        return [...acc, item.target.fieldId];
                    }
                }

                return acc;
            },
            [],
        );
    };

    const fieldsToChange = traverseFilterGroup(metricQueryDimensionFilters);

    return fieldsToChange.length > 0
        ? {
              filter: dashboardFilterRule,
              overrideData: {
                  baseTimeDimensionName,
                  fieldsToChange,
              },
          }
        : { filter: dashboardFilterRule };
};

export const getOverriddenChartFilterRuleIds = ({
    chartFilters,
    dashboardFilters,
    explore,
}: {
    chartFilters: Filters;
    dashboardFilters: DashboardFilters | undefined;
    explore: Explore | undefined;
}): Set<string> => {
    if (!dashboardFilters) {
        return new Set();
    }

    const timeBasedOverrideMap =
        dashboardFilters.dimensions.reduce<TimeBasedOverrideMap>(
            (overrideMap, dashboardFilter) => {
                const { overrideData } =
                    trackWhichTimeBasedMetricFiltersToOverride(
                        chartFilters.dimensions,
                        dashboardFilter,
                        explore,
                    );

                return overrideData
                    ? {
                          ...overrideMap,
                          [dashboardFilter.id]: overrideData,
                      }
                    : overrideMap;
            },
            {},
        );
    const getOverriddenRuleIds = (
        chartFilterGroup: FilterGroup | undefined,
        dashboardFilterRules: DashboardFilterRule[],
        overrideMap: TimeBasedOverrideMap | undefined,
    ) =>
        getItemsFromFilterGroup(chartFilterGroup)
            .filter(isFilterRule)
            .filter((chartFilter) =>
                dashboardFilterRules.some((dashboardFilter) =>
                    doesDashboardFilterOverrideChartFilter(
                        chartFilter,
                        dashboardFilter,
                        overrideMap,
                    ),
                ),
            )
            .map((filter) => filter.id);

    return new Set([
        ...getOverriddenRuleIds(
            chartFilters.dimensions,
            dashboardFilters.dimensions,
            timeBasedOverrideMap,
        ),
        ...getOverriddenRuleIds(
            chartFilters.metrics,
            dashboardFilters.metrics,
            undefined,
        ),
    ]);
};








export const addDashboardFiltersToMetricQuery = (
    metricQuery: MetricQuery,
    dashboardFilters: DashboardFilters,
    explore?: Explore,
): MetricQuery => {
    const timeBasedOverrideMap: TimeBasedOverrideMap = {};



    const processedDimensionFilters = dashboardFilters.dimensions
        .filter((filter) => !isEmptyDashboardFilterRule(filter))
        .map((filter) => {
            const result = trackWhichTimeBasedMetricFiltersToOverride(
                metricQuery.filters?.dimensions,
                filter,
                explore,
            );
            if (result.overrideData) {
                timeBasedOverrideMap[filter.id] = result.overrideData;
            }
            return result.filter;
        })
        .map(convertDashboardFilterRuleToFilterRule);

    return {
        ...metricQuery,
        filters: {
            dimensions: overrideFilterGroupWithFilterRules(
                metricQuery.filters?.dimensions,
                processedDimensionFilters,
                timeBasedOverrideMap,
            ),
            metrics: overrideFilterGroupWithFilterRules(
                metricQuery.filters?.metrics,
                dashboardFilters.metrics
                    .filter((filter) => !isEmptyDashboardFilterRule(filter))
                    .map(convertDashboardFilterRuleToFilterRule),
                undefined,
            ),
            tableCalculations: overrideFilterGroupWithFilterRules(
                metricQuery.filters?.tableCalculations,
                dashboardFilters.tableCalculations
                    .filter((filter) => !isEmptyDashboardFilterRule(filter))
                    .map(convertDashboardFilterRuleToFilterRule),
                undefined,
            ),
        },
    };
};


export const getAvailableFilterFieldIds = (explore: Explore): string[] => [
    ...Object.entries(getDimensionMapFromTables(explore.tables))
        .filter(([, field]) => isFilterableDimension(field) && !field.hidden)
        .map(([fieldId]) => fieldId),
    ...Object.entries(getMetricsMapFromTables(explore.tables))
        .filter(([, field]) => !field.hidden)
        .map(([fieldId]) => fieldId),
];

export const applyDashboardFiltersForTile = ({
    tileUuid,
    metricQuery,
    dashboardFilters,
    explore,
}: {
    tileUuid: string;
    metricQuery: MetricQuery;
    dashboardFilters: DashboardFilters;
    explore: Explore;
}): {
    metricQuery: MetricQuery;
    appliedDashboardFilters: DashboardFilters;
} => {
    const appliedDashboardFilters = getDashboardFiltersForTileAndTables(
        tileUuid,
        getAvailableFilterFieldIds(explore),
        dashboardFilters,
    );
    return {
        metricQuery: addDashboardFiltersToMetricQuery(
            metricQuery,
            appliedDashboardFilters,
            explore,
        ),
        appliedDashboardFilters,
    };
};

export const createFilterRuleFromModelRequiredFilterRule = (
    filter: ModelRequiredFilterRule,
    tableName: string,
): FilterRule => ({
    id: filter.id,
    target: {
        fieldId: convertFieldRefToFieldId(filter.target.fieldRef, tableName),
    },
    operator: filter.operator,
    values: filter.values,
    ...(filter.settings?.unitOfTime && {
        settings: {
            unitOfTime: filter.settings.unitOfTime,
        },
    }),
    required: filter.required === undefined ? true : filter.required,
});

export const isFilterRuleInQuery = (
    dimension: Dimension,
    filterRule: FilterRule,
    dimensionsFilterGroup: FilterGroup | undefined,
    explore: Explore,
): undefined | boolean => {
    if (!dimensionsFilterGroup) return undefined;

    const getDimensionFromExplore = (fieldId: string): Dimension | undefined =>
        Object.values(explore.tables)
            .flatMap((table) => Object.values(table.dimensions))
            .find(
                (candidateDimension) =>
                    getItemId(candidateDimension) === fieldId,
            );

    const isCompatibleDerivedTimeDimension = (
        candidateDimension: Dimension,
    ): boolean => {
        const shouldAllowSiblingTimeDimensions =
            dimension.isIntervalBase || dimension.timeInterval !== undefined;

        if (!shouldAllowSiblingTimeDimensions) {
            return false;
        }

        const requiredBaseDimensionName = getBaseTimeDimensionName(dimension);
        const candidateBaseDimensionName =
            getBaseTimeDimensionName(candidateDimension);

        return (
            requiredBaseDimensionName !== undefined &&
            candidateBaseDimensionName === requiredBaseDimensionName &&
            candidateDimension.table === dimension.table &&
            getFilterTypeFromItem(candidateDimension) ===
                getFilterTypeFromItem(dimension)
        );
    };

    return getFilterRulesFromGroup(dimensionsFilterGroup).some((queryRule) => {
        if (queryRule.target.fieldId === filterRule.target.fieldId) {
            return true;
        }

        const queryDimension = getDimensionFromExplore(
            queryRule.target.fieldId,
        );
        return queryDimension
            ? isCompatibleDerivedTimeDimension(queryDimension)
            : false;
    });
};

export const reduceRequiredDimensionFiltersToFilterRules = (
    requiredFilters: ModelRequiredFilterRule[],
    filters: FilterGroup | undefined,
    explore: Explore,
): FilterRule[] => {
    const table = explore.tables[explore.baseTable];

    return requiredFilters.reduce<FilterRule[]>((acc, filter): FilterRule[] => {
        let dimension: Dimension | undefined;

        const filterRule = createFilterRuleFromModelRequiredFilterRule(
            filter,
            table.name,
        );

        if (isJoinModelRequiredFilter(filter)) {
            const joinedTable = explore.tables[filter.target.tableName];

            if (joinedTable) {
                dimension = Object.values(joinedTable.dimensions).find(
                    (d) => getItemId(d) === filterRule.target.fieldId,
                );
            }
        } else {
            dimension = Object.values(table.dimensions).find(
                (tc) => getItemId(tc) === filterRule.target.fieldId,
            );
        }

        if (
            dimension &&
            !isFilterRuleInQuery(dimension, filterRule, filters, explore)
        ) {
            return [...acc, filterRule];
        }
        return acc;
    }, []);
};

export const resetRequiredFilterRules = (
    filterGroup: FilterGroup,
    requiredFiltersRef: string[],
): FilterGroup => {

    if (!isFilterGroup(filterGroup)) return filterGroup;

    const filterGroupItems = isAndFilterGroup(filterGroup)
        ? filterGroup.and
        : filterGroup.or;


    const updatedItems = filterGroupItems.map((filterGroupItem) => {

        if (
            isFilterRule(filterGroupItem) &&
            !requiredFiltersRef.includes(filterGroupItem.target.fieldId)
        ) {

            const newFilterRule: FilterGroupItem = {
                ...filterGroupItem,
                required: false,
            };
            return newFilterRule;
        }

        if (isFilterGroup(filterGroupItem)) {
            return resetRequiredFilterRules(
                filterGroupItem,
                requiredFiltersRef,
            );
        }

        return filterGroupItem;
    });

    return {
        ...filterGroup,
        [getFilterGroupItemsPropertyName(filterGroup)]: updatedItems,
    };
};

export type UnmetFilterRequirement =
    | { type: 'single'; filter: DashboardFilterRule }
    | { type: 'group'; groupId: string; filters: DashboardFilterRule[] };

export type FilterRequirementRule = {
    type: 'single' | 'group';




    id: string;
    members: DashboardFilterRule[];
};








export const getFilterRequirementRules = (
    dashboardFilters: Pick<DashboardFilters, 'dimensions' | 'metrics'>,
): FilterRequirementRule[] => {
    const filterRules = [
        ...dashboardFilters.dimensions,
        ...dashboardFilters.metrics,
    ];

    const rules: FilterRequirementRule[] = [];
    const groupRulesById = new Map<string, FilterRequirementRule>();
    filterRules.forEach((filterRule) => {
        if (filterRule.required) {
            rules.push({
                type: 'single',
                id: filterRule.id,
                members: [filterRule],
            });
            return;
        }
        if (!filterRule.requiredGroupId) return;

        const existingRule = groupRulesById.get(filterRule.requiredGroupId);
        if (existingRule) {
            existingRule.members.push(filterRule);
            return;
        }
        const rule: FilterRequirementRule = {
            type: 'group',
            id: filterRule.requiredGroupId,
            members: [filterRule],
        };
        groupRulesById.set(filterRule.requiredGroupId, rule);
        rules.push(rule);
    });
    return rules;
};







export const isValuelessDashboardFilterRule = (
    rule: DashboardFilterRule,
): boolean => rule.disabled === true || isEmptyDashboardFilterRule(rule);


export const isRequirementRuleSatisfied = (
    rule: FilterRequirementRule,
): boolean =>
    rule.members.some((member) => !isValuelessDashboardFilterRule(member));






export const getUnmetFilterRequirements = (
    dashboardFilters: DashboardFilters,
): UnmetFilterRequirement[] =>
    getFilterRequirementRules(dashboardFilters)
        .filter((rule) => !isRequirementRuleSatisfied(rule))
        .map<UnmetFilterRequirement>((rule) =>
            rule.type === 'single'
                ? { type: 'single', filter: rule.members[0] }
                : { type: 'group', groupId: rule.id, filters: rule.members },
        );
