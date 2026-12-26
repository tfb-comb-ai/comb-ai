// @ts-nocheck
import { type AnyType } from './any';
import { type DimensionType } from './field';

export enum FilterType {
    STRING = 'string',
    NUMBER = 'number',
    DATE = 'date',
    BOOLEAN = 'boolean',
}

export enum FilterOperator {
    NULL = 'isNull',
    NOT_NULL = 'notNull',
    EQUALS = 'equals',
    NOT_EQUALS = 'notEquals',
    STARTS_WITH = 'startsWith',
    ENDS_WITH = 'endsWith',
    INCLUDE = 'include',
    NOT_INCLUDE = 'doesNotInclude',
    LESS_THAN = 'lessThan',
    LESS_THAN_OR_EQUAL = 'lessThanOrEqual',
    GREATER_THAN = 'greaterThan',
    GREATER_THAN_OR_EQUAL = 'greaterThanOrEqual',
    IN_THE_PAST = 'inThePast',
    NOT_IN_THE_PAST = 'notInThePast',
    IN_THE_NEXT = 'inTheNext',
    IN_THE_CURRENT = 'inTheCurrent',
    NOT_IN_THE_CURRENT = 'notInTheCurrent',
    IN_BETWEEN = 'inBetween',
    NOT_IN_BETWEEN = 'notInBetween',
    IN_PERIOD_TO_DATE = 'inPeriodToDate',
}





const RELATIVE_DATE_FILTER_OPERATORS: ReadonlySet<FilterOperator> = new Set([
    FilterOperator.IN_THE_PAST,
    FilterOperator.NOT_IN_THE_PAST,
    FilterOperator.IN_THE_NEXT,
    FilterOperator.IN_THE_CURRENT,
    FilterOperator.NOT_IN_THE_CURRENT,
    FilterOperator.IN_PERIOD_TO_DATE,
]);

export const isRelativeDateFilterOperator = (
    operator: FilterOperator,
): boolean => RELATIVE_DATE_FILTER_OPERATORS.has(operator);

export type BaseFilterRule<O = FilterOperator, V = unknown> = {

    id: string;

    operator: O;

    values?: V[];





    includeNull?: boolean;
};

export enum UnitOfTime {
    milliseconds = 'milliseconds',
    seconds = 'seconds',
    minutes = 'minutes',
    hours = 'hours',
    days = 'days',
    weeks = 'weeks',
    months = 'months',
    quarters = 'quarters',
    years = 'years',
}

export const getUnitsOfTimeGreaterOrEqual = (
    unit: UnitOfTime,
): UnitOfTime[] => {
    const unitsInOrder: UnitOfTime[] = [
        UnitOfTime.milliseconds,
        UnitOfTime.seconds,
        UnitOfTime.minutes,
        UnitOfTime.hours,
        UnitOfTime.days,
        UnitOfTime.weeks,
        UnitOfTime.months,
        UnitOfTime.quarters,
        UnitOfTime.years,
    ];
    const index = unitsInOrder.indexOf(unit);
    if (index === -1) {

        return unitsInOrder;
    }
    return unitsInOrder.slice(index);
};

export type FieldTarget = {

    fieldId: string;
};

export interface FilterRule<
    O = FilterOperator,
    T = FieldTarget,
    V = AnyType,
    S = AnyType,
> extends BaseFilterRule<O, V> {

    id: string;

    target: T;

    settings?: S;

    disabled?: boolean;

    required?: boolean;





    caseSensitive?: boolean;
}


export interface MetricFilterRule extends FilterRule<
    FilterOperator,
    {
         fieldRef: string;
    }
> {}

type JoinModelRequiredFilterTarget = {
    fieldRef: string;
    tableName: string;
};

export interface JoinModelRequiredFilterRule extends FilterRule<
    FilterOperator,
    JoinModelRequiredFilterTarget
> {}

export type ModelRequiredFilterRule =
    | MetricFilterRule
    | JoinModelRequiredFilterRule;

export const isJoinModelRequiredFilter = (
    filter: ModelRequiredFilterRule,
): filter is JoinModelRequiredFilterRule => 'tableName' in filter.target;

export type DashboardFieldTarget = {
    fieldId: string;
    tableName: string;
    isSqlColumn?: boolean;
    fallbackType?: DimensionType;
};

export const isDashboardFieldTarget = (
    target: unknown,
): target is DashboardFieldTarget =>
    target !== null &&
    typeof target === 'object' &&
    'fieldId' in target &&
    'tableName' in target;

export type DashboardTileTarget = DashboardFieldTarget | false;










export type DashboardTileTargets = {
    [tileUuid: string]: DashboardTileTarget;
};

export type DashboardFilterRule<
    O = FilterOperator,
    T extends DashboardFieldTarget = DashboardFieldTarget,
    V = AnyType,
    S = AnyType,
> = FilterRule<O, T, V, S> & {
    tileTargets?: DashboardTileTargets;
    label: undefined | string;
    singleValue?: boolean;




    requiredGroupId?: string;






    lockedTabUuids?: string[];
};

export type FilterDashboardToRule = DashboardFilterRule & {
    target: {
        fieldName: string;
    };
};

export type DashboardFilterRuleOverride = Omit<
    DashboardFilterRule,
    'tileTargets' | 'lockedTabUuids' | 'required' | 'requiredGroupId'
>;

export type DateFilterSettings = {

    sourceTarget?: DashboardFieldTarget;

    selectedPeriod?:
        | UnitOfTime.weeks
        | UnitOfTime.months
        | UnitOfTime.quarters
        | UnitOfTime.years;

    unitOfTime?: UnitOfTime;

    completed?: boolean;
};

export type DateFilterRule = FilterRule<
    FilterOperator,
    unknown,
    AnyType,
    DateFilterSettings
>;

export const isDateFilterRule = (
    filter: FilterRule<FilterOperator, FieldTarget | unknown, AnyType, AnyType>,
): filter is DateFilterRule =>
    'unitOfTime' in (filter.settings || {}) ||
    'selectedPeriod' in (filter.settings || {}) ||
    'completed' in (filter.settings || {});

export type FilterGroupItem = FilterGroup | FilterRule;

export type OrFilterGroup = {

    id: string;

    or: Array<FilterGroupItem>;
};

export type AndFilterGroup = {

    id: string;

    and: Array<FilterGroupItem>;
};

export type FilterGroup = OrFilterGroup | AndFilterGroup;

export type Filters = {

    dimensions?: FilterGroup;

    metrics?: FilterGroup;

    tableCalculations?: FilterGroup;
};

export type DashboardFilters = {
    dimensions: DashboardFilterRule[];
    metrics: DashboardFilterRule[];
    tableCalculations: DashboardFilterRule[];
};

export type DashboardFiltersFromSearchParam = {
    dimensions: (Omit<DashboardFilterRule, 'tileTargets'> & {
        tileTargets?: (string | DashboardTileTargets)[];
    })[];
    metrics: (Omit<DashboardFilterRule, 'tileTargets'> & {
        tileTargets?: (string | DashboardTileTargets)[];
    })[];
    tableCalculations: (Omit<DashboardFilterRule, 'tileTargets'> & {
        tileTargets?: (string | DashboardTileTargets)[];
    })[];
};



export const isOrFilterGroup = (
    value: FilterGroupItem,
): value is OrFilterGroup => 'or' in value;

export const isAndFilterGroup = (
    value: FilterGroupItem,
): value is AndFilterGroup => 'and' in value;

export const isFilterGroup = (value: FilterGroupItem): value is FilterGroup =>
    isOrFilterGroup(value) || isAndFilterGroup(value);

export const isFilterRule = (
    value: BaseFilterRule | FilterGroupItem,
): value is FilterRule =>
    'id' in value && 'target' in value && 'operator' in value;

export const isFilterTarget = (value: unknown): value is FieldTarget =>
    !!value && typeof value === 'object' && 'fieldId' in value;

export const isMetricFilterTarget = (
    value: unknown,
): value is { fieldRef: string } =>
    !!value && typeof value === 'object' && 'fieldRef' in value;

export const flattenFilterGroup = (filterGroup: FilterGroup): FilterRule[] => {

    const groupItems: FilterGroupItem[] | undefined = isAndFilterGroup(
        filterGroup,
    )
        ? filterGroup.and
        : filterGroup.or;

    return (groupItems || []).flatMap((item) => {
        if (isFilterGroup(item)) {
            return flattenFilterGroup(item);
        }

        return [item];
    });
};

export const getFilterRules = (filters: Filters): FilterRule[] => {
    const rules: FilterRule[] = [];

    if (filters.dimensions) {
        rules.push(...flattenFilterGroup(filters.dimensions));
    }
    if (filters.metrics) {
        rules.push(...flattenFilterGroup(filters.metrics));
    }
    if (filters.tableCalculations) {
        rules.push(...flattenFilterGroup(filters.tableCalculations));
    }
    return rules;
};

export const updateFieldIdInFilterGroupItem = (
    filterGroupItem: FilterGroupItem,
    previousName: string,
    newName: string,
): void => {
    if (isFilterGroup(filterGroupItem)) {
        // eslint-disable-next-line @typescript-eslint/no-use-before-define
        updateFieldIdInFilters(filterGroupItem, previousName, newName);
    } else if (filterGroupItem.target.fieldId === previousName) {
        // eslint-disable-next-line no-param-reassign
        filterGroupItem.target.fieldId = newName;
    }
};

export const updateFieldIdInFilters = (
    filterGroup: FilterGroup | undefined,
    previousName: string,
    newName: string,
): void => {
    if (filterGroup) {
        if (isOrFilterGroup(filterGroup)) {
            filterGroup.or.forEach((item) =>
                updateFieldIdInFilterGroupItem(item, previousName, newName),
            );
        } else if (isAndFilterGroup(filterGroup)) {
            filterGroup.and.forEach((item) =>
                updateFieldIdInFilterGroupItem(item, previousName, newName),
            );
        }
    }
};

export const removeFieldFromFilterGroup = (
    filterGroup: FilterGroup | undefined,
    fieldId: string,
): FilterGroup | undefined => {
    if (!filterGroup) {
        return undefined;
    }

    const removeFiltersGroupItems = (
        items: FilterGroupItem[],
    ): FilterGroupItem[] =>
        items.reduce<FilterGroupItem[]>((acc, item) => {
            if (isFilterGroup(item)) {
                const updatedGroup = removeFieldFromFilterGroup(item, fieldId);
                if (updatedGroup) {
                    acc.push(updatedGroup);
                }
            } else if (item.target.fieldId !== fieldId) {

                acc.push(item);
            }
            return acc;
        }, []);

    if (isOrFilterGroup(filterGroup)) {
        const updatedItems = removeFiltersGroupItems(filterGroup.or);
        if (updatedItems.length === 0) {
            return undefined;
        }
        return {
            ...filterGroup,
            or: updatedItems,
        };
    }
    const updatedItems = removeFiltersGroupItems(filterGroup.and);
    if (updatedItems.length === 0) {
        return undefined;
    }
    return {
        ...filterGroup,
        and: updatedItems,
    };
};

type DashboardDimensionOverrideMatch = {
    savedFilterIndex: number;
    overrideIndex: number;
};

export const getDashboardDimensionOverrideMatches = (
    savedFilters: DashboardFilterRule[],
    overrides: DashboardFilterRuleOverride[],
): DashboardDimensionOverrideMatch[] => {
    const savedIds = new Set(savedFilters.map(({ id }) => id));
    const appliedOverrideIds = new Set<string>();

    return savedFilters.reduce<DashboardDimensionOverrideMatch[]>(
        (matches, savedFilter, savedFilterIndex) => {
            const exactMatchIndex = overrides.findIndex(
                ({ id }) => id === savedFilter.id,
            );
            const overrideIndex =
                exactMatchIndex >= 0
                    ? exactMatchIndex
                    : overrides.findIndex(
                          (override) =>
                              !savedIds.has(override.id) &&
                              !appliedOverrideIds.has(override.id) &&
                              override.target.fieldId ===
                                  savedFilter.target.fieldId &&
                              override.target.tableName ===
                                  savedFilter.target.tableName,
                      );

            if (overrideIndex >= 0) {
                appliedOverrideIds.add(overrides[overrideIndex].id);
                matches.push({ savedFilterIndex, overrideIndex });
            }

            return matches;
        },
        [],
    );
};

export const applyDimensionOverrides = (
    dashboardFilters: DashboardFilters,
    overrides: DashboardFilters | DashboardFilterRule[],
) => {
    const overrideArray =
        overrides instanceof Array ? overrides : overrides.dimensions;
    const matches = getDashboardDimensionOverrideMatches(
        dashboardFilters.dimensions,
        overrideArray,
    );
    const overrideIndexBySavedFilterIndex = new Map(
        matches.map(({ savedFilterIndex, overrideIndex }) => [
            savedFilterIndex,
            overrideIndex,
        ]),
    );
    const savedIds = new Set(dashboardFilters.dimensions.map((d) => d.id));
    const appliedOverrideIds = new Set(
        matches.map(({ overrideIndex }) => overrideArray[overrideIndex].id),
    );

    const overriddenDimensions = dashboardFilters.dimensions.map(
        (dimension, savedFilterIndex) => {
            const overrideIndex =
                overrideIndexBySavedFilterIndex.get(savedFilterIndex);
            if (overrideIndex === undefined) return dimension;

            const override = overrideArray[overrideIndex];
            return {
                ...override,




                id: dimension.id,
                tileTargets: dimension.tileTargets,
                lockedTabUuids: dimension.lockedTabUuids,
                required: dimension.required,
                requiredGroupId: dimension.requiredGroupId,
            };
        },
    );





    const newDimensions = overrideArray
        .filter((o) => !savedIds.has(o.id) && !appliedOverrideIds.has(o.id))
        .map((o) => ({
            ...o,
            required: undefined,
            requiredGroupId: undefined,
        }));
    overriddenDimensions.push(...newDimensions);

    return overriddenDimensions;
};

export const applyMetricOverrides = (
    dashboardFilters: DashboardFilters,
    overrides: DashboardFilters | DashboardFilterRule[],
) => {
    const overrideArray =
        overrides instanceof Array ? overrides : overrides.metrics;


    return dashboardFilters.metrics.map((metric) => {
        const override = overrideArray.find((o) => o.id === metric.id);
        if (override) {
            return {
                ...override,



                tileTargets: metric.tileTargets,
                lockedTabUuids: metric.lockedTabUuids,
                required: metric.required,
                requiredGroupId: metric.requiredGroupId,
            };
        }
        return metric;
    });
};

export const isDashboardFilterRule = (
    value: BaseFilterRule,
): value is DashboardFilterRule =>
    isFilterRule(value) && 'tableName' in value.target;

export enum FilterGroupOperator {
    and = 'and',
    or = 'or',
}

export const convertDashboardFiltersToFilters = (
    dashboardFilters: DashboardFilters,
): Filters => {
    const { dimensions, metrics, tableCalculations } = dashboardFilters;
    const filters: Filters = {};
    if (dimensions.length > 0) {
        filters.dimensions = {
            id: 'dashboard_dimension_filters',
            and: dimensions.map((dimension) => dimension),
        };
    }
    if (metrics.length > 0) {
        filters.metrics = {
            id: 'dashboard_dimension_metrics',
            and: metrics.map((metric) => metric),
        };
    }
    if (tableCalculations.length > 0) {
        filters.tableCalculations = {
            id: 'dashboard_tablecalculation_filters',
            and: tableCalculations.map((tableCalculation) => tableCalculation),
        };
    }
    return filters;
};

const isDashboardTileTargetFilterOverride = (
    filter: string | Record<string, DashboardTileTarget>,
): filter is Record<string, DashboardTileTarget> =>
    typeof filter === 'object' || typeof filter === 'boolean';

export const convertDashboardFiltersParamToDashboardFilters = (
    dashboardFilters: DashboardFiltersFromSearchParam,
): DashboardFilters =>
    Object.entries(dashboardFilters).reduce(
        (result, [key, value]) => ({
            ...result,
            [key]: value.map((f) => ({
                ...f,
                ...(f.tileTargets && {
                    tileTargets: f.tileTargets.reduce<
                        Record<string, DashboardTileTarget>
                    >((tileTargetsResult, tileTarget) => {
                        const targetName = Object.keys(tileTarget)[0];
                        const targetValue = Object.values(tileTarget)[0];
                        if (isDashboardTileTargetFilterOverride(tileTarget)) {
                            return {
                                ...tileTargetsResult,
                                ...{ [targetName]: targetValue },
                            };
                        }
                        return tileTargetsResult;
                    }, {}),
                }),
            })),
        }),
        { dimensions: [], metrics: [], tableCalculations: [] },
    );

export const compressDashboardFiltersToParam = (
    dashboardFilters: DashboardFilters,
): DashboardFiltersFromSearchParam =>
    Object.entries(dashboardFilters).reduce(
        (result, [key, value]) => ({
            ...result,
            [key]: value.map((f) => ({
                ...f,
                ...(f.tileTargets && {
                    tileTargets: Object.entries(f.tileTargets).reduce(
                        (
                            tileTargetsResult: Array<{
                                [tile: string]: DashboardTileTarget;
                            }>,
                            [tileTargetKey, tileTargetValue],
                        ) => {



                            if (
                                tileTargetValue !== false &&
                                isDashboardFieldTarget(tileTargetValue) &&
                                tileTargetValue.fieldId === f.target.fieldId &&
                                tileTargetValue.tableName === f.target.tableName
                            ) {
                                return tileTargetsResult;
                            }

                            return [
                                ...tileTargetsResult,
                                {
                                    [tileTargetKey]: tileTargetValue,
                                },
                            ];
                        },
                        [],
                    ),
                }),
            })),
        }),
        { dimensions: [], metrics: [], tableCalculations: [] },
    );

export const isFilterRuleDefinedForFieldId = (
    filterGroup: FilterGroup,
    fieldId: string,
    isInterval: boolean = false,
): boolean => {

    const filterGroupItems = isAndFilterGroup(filterGroup)
        ? filterGroup.and
        : filterGroup.or;


    const isMatchingFieldId = (item: FilterGroupItem) => {
        if (!isFilterGroup(item)) {

            return isInterval
                ? item.target.fieldId.startsWith(fieldId)
                : item.target.fieldId === fieldId;
        }
        return false;
    };
    const isFilterRulePresent = (
        item: OrFilterGroup | AndFilterGroup | FilterRule,
    ): boolean => {
        if (isMatchingFieldId(item)) {
            return true;
        }
        if (isFilterGroup(item)) {

            return isFilterRuleDefinedForFieldId(item, fieldId, isInterval);
        }
        return false;
    };

    return filterGroupItems.some(isFilterRulePresent);
};





export type TimeBasedOverrideMap = Record<
    string,
    {
        baseTimeDimensionName: string;
        fieldsToChange: string[];
    }
>;
