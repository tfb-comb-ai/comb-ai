// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, resolveBiUiString as shuziBiResolveUiString, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    countTotalFilterRules,
    FilterGroupOperator,
    FilterOperator,
    getFilterExpression,
    getItemId,
    getVisibleFields,
    isFilterExpression,
    isFilterableField,
    isTimeZone,
    overrideFilterGroupWithFilterRules,
    reduceRequiredDimensionFiltersToFilterRules,
    resetRequiredFilterRules,
    type FilterRule,
    type FilterExpression,
    type Filters,
} from '@lightdash/common';
import { Badge, Box, Text, Tooltip } from '@mantine/core';
import {
    memo,
    useCallback,
    useEffect,
    useMemo,
    useState,
    type FC,
    type ReactNode,
} from 'react';
import {
    explorerActions,
    selectAdditionalMetrics,
    selectCustomDimensions,
    selectFilters,
    selectIsEditMode,
    selectIsFiltersExpanded,
    selectMetricQuery,
    selectParameters,
    selectTableCalculations,
    selectTableName,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { MergeFiltersCard } from '../../../features/mergeQuery/components/MergeFiltersCard';
import { useMergeSafe } from '../../../features/mergeQuery/context/useMerge';
import { useExplore } from '../../../hooks/useExplore';
import { useExplorerQuery } from '../../../hooks/useExplorerQuery';
import { useProject } from '../../../hooks/useProject';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { ExplorerSection } from '../../../providers/Explorer/types';
import CollapsableCard from '../../common/CollapsableCard/CollapsableCard';
import FiltersForm from '../../common/Filters';
import { getConditionalRuleLabelFromItem } from '../../common/Filters/FilterInputs/utils';
import FiltersProvider from '../../common/Filters/FiltersProvider';
import { useFieldsWithSuggestions } from './useFieldsWithSuggestions';

const QueryAFiltersCard: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const project = useProject(projectUuid);

    const filterIsOpen = useExplorerSelector(selectIsFiltersExpanded);
    const additionalMetrics = useExplorerSelector(selectAdditionalMetrics);
    const customDimensions = useExplorerSelector(selectCustomDimensions);
    const tableCalculations = useExplorerSelector(selectTableCalculations);
    const filters = useExplorerSelector(selectFilters);
    const isEditMode = useExplorerSelector(selectIsEditMode);
    const parameterValues = useExplorerSelector(selectParameters);
    const dispatch = useExplorerDispatch();

    const tableName = useExplorerSelector(selectTableName);
    const metricQuery = useExplorerSelector(selectMetricQuery);
    const { data } = useExplore(tableName);


    const visibleFields = useMemo(
        () => (data ? getVisibleFields(data) : []),
        [data],
    );

    const [hasDefaultFiltersApplied, setHasDefaultFiltersApplied] =
        useState(false);


    const [hasEverOpened, setHasEverOpened] = useState(false);
    useEffect(() => {
        if (filterIsOpen && !hasEverOpened) {
            setHasEverOpened(true);
        }
    }, [filterIsOpen, hasEverOpened]);

    const processedFilters = useMemo(() => {
        let unsavedQueryFilters = filters;



        if (unsavedQueryFilters.dimensions && data?.tables?.[data.baseTable]) {
            const requiredFilters =
                data.tables[data.baseTable].requiredFilters || [];
            const allRequiredFilters: FilterRule[] =
                reduceRequiredDimensionFiltersToFilterRules(
                    requiredFilters,
                    undefined,
                    data,
                );
            const allFilterRefs = allRequiredFilters.map(
                (filter) => filter.target.fieldId,
            );
            const updatedDimensionFilters = resetRequiredFilterRules(
                unsavedQueryFilters.dimensions,
                allFilterRefs,
            );
            unsavedQueryFilters = {
                ...unsavedQueryFilters,
                dimensions: updatedDimensionFilters,
            };
        }



        if (data?.tables?.[data.baseTable]) {
            const requiredFilters = data.tables[
                data.baseTable
            ].requiredFilters?.filter((filter) => filter.required !== false);
            if (requiredFilters && requiredFilters.length > 0) {
                const reducedRules: FilterRule[] =
                    reduceRequiredDimensionFiltersToFilterRules(
                        requiredFilters,
                        unsavedQueryFilters.dimensions,
                        data,
                    );
                unsavedQueryFilters = {
                    ...unsavedQueryFilters,
                    dimensions: overrideFilterGroupWithFilterRules(
                        unsavedQueryFilters.dimensions,
                        reducedRules,
                        undefined,
                    ),
                };
            }
        }


        if (tableName.length === 0) {
            if (hasDefaultFiltersApplied) setHasDefaultFiltersApplied(false);
            unsavedQueryFilters = {
                ...unsavedQueryFilters,
                dimensions: undefined,
            };
        }

        return unsavedQueryFilters;
    }, [filters, data, tableName, hasDefaultFiltersApplied]);


    const { queryResults } = useExplorerQuery();
    const rows = queryResults.rows;

    const setFilters = useCallback(
        (newFilters: Filters) => {
            dispatch(explorerActions.setFilters(newFilters));
        },
        [dispatch],
    );
    const toggleExpandedSection = useCallback(
        (section: ExplorerSection) => {
            dispatch(explorerActions.toggleExpandedSection(section));
        },
        [dispatch],
    );

    const totalActiveFilters: number = useMemo(
        () => countTotalFilterRules(processedFilters),
        [processedFilters],
    );

    useEffect(() => {
        if (hasDefaultFiltersApplied) return;
        const defaultFilters = data?.tables[
            data.baseTable
        ]?.requiredFilters?.filter((filter) => filter.required === false);

        if (
            data &&
            defaultFilters !== undefined &&
            defaultFilters.length === 0
        ) {

            setHasDefaultFiltersApplied(true);
            return;
        }
        const isEmptyMetricQuery =
            metricQuery.metrics.length === 0 &&
            metricQuery.tableCalculations.length === 0 &&
            metricQuery.dimensions.length === 0;

        if (
            isEditMode &&
            isEmptyMetricQuery &&
            data &&
            defaultFilters &&
            defaultFilters.length > 0
        ) {
            const reducedRules: FilterRule[] =
                reduceRequiredDimensionFiltersToFilterRules(
                    defaultFilters,
                    undefined,
                    data,
                );
            setHasDefaultFiltersApplied(true);
            setFilters({
                metrics: undefined,
                tableCalculations: undefined,
                dimensions: overrideFilterGroupWithFilterRules(
                    processedFilters.dimensions,
                    reducedRules,
                    undefined,
                ),
            });
        }
    }, [
        hasDefaultFiltersApplied,
        data,
        tableName,
        metricQuery,
        isEditMode,
        processedFilters.dimensions,
        setFilters,
    ]);


    const fieldsWithSuggestions = useFieldsWithSuggestions({
        exploreData: data,
        rows: filterIsOpen ? rows : undefined,
        customDimensions,
        additionalMetrics,
        tableCalculations,
        includeHiddenFields: false,
    });

    const filterRuleLabels = useMemo(() => {
        const filterExpression = getFilterExpression(processedFilters);
        if (!filterExpression) return [];

        const renderRuleLabel = (filterRule: FilterRule): ReactNode => {
            const field = visibleFields.find(
                (f) => getItemId(f) === filterRule.target.fieldId,
            );
            if (field && isFilterableField(field)) {
                const labels = getConditionalRuleLabelFromItem(
                    filterRule,
                    field, shuziBiResolveUiString
                );
                return (
                    <>
                        {labels.field} {labels.operator}
                        {filterRule.operator !== FilterOperator.NULL &&
                        filterRule.operator !== FilterOperator.NOT_NULL ? (
                            <>
                                {' '}
                                <Text span fw={600}>
                                    {labels.value}
                                </Text>
                            </>
                        ) : (
                            ''
                        )}
                    </>
                );
            }
            return (
                <> <ShuziBiText i18nKey="lightdash:ui_tried_to_reference_field_with_unknown_id_89392b36" />{' '}
                    {filterRule.target.fieldId}
                </>
            );
        };

        const renderRule = (
            filterRule: FilterRule,
            depth: number,
            key: string,
        ): ReactNode => (
            <Box key={key} style={{ paddingLeft: depth * 12 }}>
                {renderRuleLabel(filterRule)}
            </Box>
        );

        const renderExpression = (
            expression: FilterExpression,
            depth = 0,
            path = 'root',
            nested = false,
        ): ReactNode[] => {
            const lines: ReactNode[] = [];
            const showParentheses = nested && expression.items.length > 1;
            const showOperators =
                nested || expression.operator === FilterGroupOperator.or;
            const isLeafGroup = expression.items.every(
                (item) => !isFilterExpression(item),
            );

            if (showParentheses && isLeafGroup) {
                return [
                    <Box key={path} style={{ paddingLeft: depth * 12 }}>
                        {expression.items.map((item, index) => {
                            if (isFilterExpression(item)) return null;
                            return (
                                <span key={`${path}-${item.id}`}>
                                    {index > 0 ? (
                                        <>
                                            <Text span c="dimmed" fw={600}>
                                                {expression.operator.toUpperCase()}
                                            </Text>{' '}
                                        </>
                                    ) : null}
                                    {renderRuleLabel(item)}{' '}
                                </span>
                            );
                        })}
                    </Box>,
                ];
            }

            if (showParentheses) {
                lines.push(
                    <Box
                        key={`${path}-start`}
                        style={{ paddingLeft: depth * 12 }}
                    >
                        (
                    </Box>,
                );
            }

            expression.items.forEach((item, index) => {
                const itemDepth = showParentheses ? depth + 1 : depth;
                if (index > 0 && showOperators) {
                    lines.push(
                        <Text
                            key={`${path}-${index}-operator`}
                            c="dimmed"
                            fw={600}
                            style={{ paddingLeft: itemDepth * 12 }}
                        >
                            {expression.operator.toUpperCase()}
                        </Text>,
                    );
                }

                if (isFilterExpression(item)) {
                    lines.push(
                        ...renderExpression(
                            item,
                            itemDepth,
                            `${path}-${index}`,
                            true,
                        ),
                    );
                } else {
                    lines.push(
                        renderRule(item, itemDepth, `${path}-${item.id}`),
                    );
                }
            });

            if (showParentheses) {
                lines.push(
                    <Box
                        key={`${path}-end`}
                        style={{ paddingLeft: depth * 12 }}
                    >
                        )
                    </Box>,
                );
            }

            return lines;
        };

        return renderExpression(filterExpression);
    }, [processedFilters, visibleFields, shuziBiLocale]);

    return (
        <CollapsableCard
            isOpen={filterIsOpen}
            title={shuziBiTranslate("lightdash:ui_filters_b7ca5e11")}
            disabled={!tableName || (totalActiveFilters === 0 && !isEditMode)}
            toggleTooltip={
                totalActiveFilters === 0 && !isEditMode
                    ? 'This chart has no filters'
                    : ''
            }
            onToggle={() => toggleExpandedSection(ExplorerSection.FILTERS)}
            headerElement={
                <>
                    {totalActiveFilters > 0 && !filterIsOpen ? (
                        <Tooltip
                            arrowOffset={12}
                            label={
                                <div
                                    style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '2px',
                                        fontSize: 'var(--mantine-font-size-xs)',
                                        lineHeight:
                                            'var(--mantine-line-height-xs)',
                                    }}
                                >
                                    {filterRuleLabels}
                                </div>
                            }
                            position="bottom-start"
                        >
                            <Badge>
                                {totalActiveFilters} <ShuziBiText i18nKey="lightdash:ui_active_filter_fadd26c8" /> {totalActiveFilters === 1 ? '' : 's'}
                            </Badge>
                        </Tooltip>
                    ) : null}
                    {totalActiveFilters > 0 && filterIsOpen && !isEditMode ? (
                        <Text c="gray" fz="sm"> <ShuziBiText i18nKey="lightdash:ui_you_must_be_in_edit_or_explore_mode_to_change_the_filters_aed1df89" /> </Text>
                    ) : null}
                </>
            }
        >
            {hasEverOpened && (
                <FiltersProvider
                    projectUuid={projectUuid}
                    itemsMap={fieldsWithSuggestions}
                    startOfWeek={
                        project.data?.warehouseConnection?.startOfWeek ??
                        undefined
                    }
                    popoverProps={{
                        withinPortal: true,
                    }}
                    baseTable={data?.baseTable}
                    parameterValues={parameterValues}
                    metricQueryTimezone={
                        metricQuery.timezone && isTimeZone(metricQuery.timezone)
                            ? metricQuery.timezone
                            : undefined
                    }
                >
                    <FiltersForm
                        isEditMode={isEditMode}
                        filters={processedFilters}
                        setFilters={setFilters}
                    />
                </FiltersProvider>
            )}
        </CollapsableCard>
    );
});






const FiltersCard: FC = memo(() => {
    const merge = useMergeSafe();
    if (merge?.isMerging && merge.additionalSources[0]?.exploreName) {
        return <MergeFiltersCard />;
    }
    return <QueryAFiltersCard />;
});

export default FiltersCard;
