// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { getItemLabel, getItemMap, isField } from '@lightdash/common';
import { Box, Loader, Text } from '@mantine/core';
import { memo, useCallback, useMemo, useState, type FC } from 'react';
import {
    explorerActions,
    selectAdditionalMetrics,
    selectChartConfig,
    selectColumnOrder,
    selectCustomDimensions,
    selectIsEditMode,
    selectParameters,
    selectTableCalculations,
    selectTableName,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { useMergeSafe } from '../../../features/mergeQuery/context/useMerge';
import { resolveMergeColumnOrder } from '../../../features/mergeQuery/utils/resolveMergeColumnOrder';
import { useColumnTotalsEnabledByDefault } from '../../../hooks/useAsyncCalculateTotal';
import { useColumns } from '../../../hooks/useColumns';
import { useExplore } from '../../../hooks/useExplore';
import { useExplorerQuery } from '../../../hooks/useExplorerQuery';
import type {
    useGetReadyQueryResults,
    useInfiniteQueryResults,
} from '../../../hooks/useQueryResults';
import { TrackSection } from '../../../providers/Tracking/TrackingProvider';
import { SectionName } from '../../../types/Events';
import PivotTable from '../../common/PivotTable';
import Table from '../../common/Table';
import { JsonViewerModal } from '../../JsonViewerModal';
import CellContextMenu from './CellContextMenu';
import ColumnHeaderContextMenu from './ColumnHeaderContextMenu';
import {
    EmptyStateExploreLoading,
    EmptyStateNoColumns,
    EmptyStateNoTableData,
    ExploreLoadingState,
    MissingRequiredParameters,
    NoTableSelected,
} from './ExplorerResultsNonIdealStates';
import { ResultsViewMode } from './types';
import { useGroupedResultsAvailability } from './useGroupedResultsAvailability';
import { usePivotTableData } from './usePivotTableData';

const getQueryStatus = (
    query: ReturnType<typeof useGetReadyQueryResults>,
    queryResults: ReturnType<typeof useInfiniteQueryResults>,
): 'loading' | 'error' | 'idle' | 'success' => {
    const isCreatingQuery = query.isFetching;
    const isFetchingFirstPage = queryResults.isFetchingFirstPage;


    if (queryResults.error || query.error) {
        return 'error';
    } else if (isCreatingQuery || isFetchingFirstPage) {
        return 'loading';
    } else if (!query.data) {
        return 'idle';
    } else if (query.status === 'success') {
        return 'success';
    } else {
        return 'error';
    }
};

type ExplorerResultsProps = {
    viewMode: ResultsViewMode;
};

export const ExplorerResults = memo(({ viewMode }: ExplorerResultsProps) => {
    const dispatch = useExplorerDispatch();
    const columns = useColumns();
    const isEditMode = useExplorerSelector(selectIsEditMode);
    const activeTableName = useExplorerSelector(selectTableName);
    const additionalMetrics = useExplorerSelector(selectAdditionalMetrics);
    const tableCalculations = useExplorerSelector(selectTableCalculations);
    const customDimensions = useExplorerSelector(selectCustomDimensions);
    const parameters = useExplorerSelector(selectParameters);


    const chartConfig = useExplorerSelector(selectChartConfig);
    const columnProperties =
        chartConfig.type === 'table' && chartConfig.config?.columns
            ? chartConfig.config.columns
            : undefined;

    const merge = useMergeSafe();
    const mergeResults = merge?.mergeResults ?? null;


    const {
        query,
        queryResults,
        unpivotedQuery,
        unpivotedQueryResults,
        unpivotedEnabled,
        missingRequiredParameters,
        projectUuid,
    } = useExplorerQuery();



    const totalsEnabledByDefault = useColumnTotalsEnabledByDefault(projectUuid);

    const dimensions = query.data?.metricQuery?.dimensions ?? [];
    const metrics = query.data?.metricQuery?.metrics ?? [];
    const explorerColumnOrder = useExplorerSelector(selectColumnOrder);
    const resultsColumnOrder = mergeResults
        ? resolveMergeColumnOrder(mergeResults.columnOrder, explorerColumnOrder)
        : explorerColumnOrder;
    const columnLimit =
        chartConfig.type === 'cartesian' && chartConfig.config
            ? chartConfig.config.columnLimit
            : undefined;


    const { hasPivotColumns: hasPivotConfig, canShowGroupedResults } =
        useGroupedResultsAvailability();

    const resultsData = useMemo(() => {


        if (mergeResults) {
            const unpivotedRunError = merge?.unpivotedRunError;
            const unpivotedRunErrors = merge?.unpivotedRunErrors ?? [];
            if (unpivotedRunError || unpivotedRunErrors.length > 0) {
                return {
                    rows: [],
                    totalResults: 0,
                    isFetchingRows: false,
                    fetchMoreRows: () => {},
                    status: 'error' as const,
                    apiError:
                        unpivotedRunError ??
                        ({
                            status: 'error',
                            error: {
                                name: 'Error',
                                statusCode: 400,
                                message: unpivotedRunErrors
                                    .map((error) => error.message)
                                    .join(' '),
                                data: {},
                            },
                        } as const),
                    queryStatus: undefined,
                };
            }
            const rawResults =
                mergeResults.unpivotedResults ?? mergeResults.results;
            return {
                rows: rawResults.rows,
                totalResults: rawResults.totalResults,
                isFetchingRows: rawResults.isFetchingRows && !rawResults.error,
                fetchMoreRows: rawResults.fetchMoreRows,
                status: rawResults.error
                    ? ('error' as const)
                    : ('success' as const),
                apiError: rawResults.error ?? undefined,
                queryStatus: rawResults.queryStatus,
            };
        }

        if (
            merge?.isMerging &&
            (merge.runError || merge.runErrors.length > 0)
        ) {
            return {
                rows: [],
                totalResults: 0,
                isFetchingRows: false,
                fetchMoreRows: () => {},
                status: 'error' as const,
                apiError:
                    merge.runError ??
                    ({
                        status: 'error',
                        error: {
                            name: 'Error',
                            statusCode: 400,
                            message: merge.runErrors
                                .map((error) => error.message)
                                .join(' '),
                            data: {},
                        },
                    } as const),
                queryStatus: undefined,
            };
        }

        if (merge?.isMerging && (merge.isRunning || merge.wasRestored)) {
            return {
                rows: [],
                totalResults: undefined,
                isFetchingRows: true,
                fetchMoreRows: () => {},
                status: 'loading' as const,
                apiError: undefined,
                queryStatus: undefined,
            };
        }

        const hasUnpivotedQuery = !!unpivotedQuery?.data?.queryUuid;


        const needsUnpivotedData = hasPivotConfig && unpivotedEnabled;


        const shouldUseUnpivotedData = needsUnpivotedData && hasUnpivotedQuery;





        if (needsUnpivotedData && !hasUnpivotedQuery) {



            const createQueryError = query.error ?? unpivotedQuery.error;
            if (createQueryError) {
                return {
                    rows: [],
                    totalResults: undefined,
                    isFetchingRows: false,
                    fetchMoreRows: () => {},
                    status: 'error' as const,
                    apiError: createQueryError,
                    queryStatus: unpivotedQueryResults.queryStatus,
                };
            }
            return {
                rows: [],
                totalResults: undefined,
                isFetchingRows: true,
                fetchMoreRows: () => {},
                status: 'loading' as const,
                apiError: undefined,
                queryStatus: unpivotedQueryResults.queryStatus,
            };
        }

        if (shouldUseUnpivotedData) {
            return {
                rows: unpivotedQueryResults.rows,
                totalResults: unpivotedQueryResults.totalResults,
                isFetchingRows:
                    unpivotedQueryResults.isFetchingRows &&
                    !unpivotedQueryResults.error,
                fetchMoreRows: unpivotedQueryResults.fetchMoreRows,
                status: getQueryStatus(unpivotedQuery, unpivotedQueryResults),
                apiError: unpivotedQuery.error ?? unpivotedQueryResults.error,
                queryStatus: unpivotedQueryResults.queryStatus,
            };
        }

        const finalStatus = getQueryStatus(query, queryResults);
        const result = {
            rows: queryResults.rows,
            totalResults: queryResults.totalResults,
            isFetchingRows: queryResults.isFetchingRows && !queryResults.error,
            fetchMoreRows: queryResults.fetchMoreRows,
            status: finalStatus,
            apiError: query.error ?? queryResults.error,
            queryStatus: queryResults.queryStatus,
        };

        return result;
    }, [
        mergeResults,
        merge?.isMerging,
        merge?.isRunning,
        merge?.wasRestored,
        merge?.runError,
        merge?.runErrors,
        merge?.unpivotedRunError,
        merge?.unpivotedRunErrors,
        unpivotedQuery,
        hasPivotConfig,
        unpivotedEnabled,
        query,
        queryResults,
        unpivotedQueryResults,
    ]);

    const {
        rows,
        totalResults: totalRows,
        isFetchingRows,
        fetchMoreRows,
        status,
        apiError,
        queryStatus,
    } = resultsData;


    const groupedResultsData = useMemo(() => {
        if (!canShowGroupedResults) {
            return null;
        }

        if (mergeResults) {
            return {
                rows: mergeResults.results.rows,
                totalResults: mergeResults.results.totalResults,
                isFetchingRows:
                    mergeResults.results.isFetchingRows &&
                    !mergeResults.results.error,
                fetchMoreRows: mergeResults.results.fetchMoreRows,
                status: mergeResults.results.error
                    ? ('error' as const)
                    : ('success' as const),
                apiError: mergeResults.results.error ?? undefined,
                pivotDetails: mergeResults.results.pivotDetails,
            };
        }

        const finalStatus = getQueryStatus(query, queryResults);
        return {
            rows: queryResults.rows,
            totalResults: queryResults.totalResults,
            isFetchingRows: queryResults.isFetchingRows && !queryResults.error,
            fetchMoreRows: queryResults.fetchMoreRows,
            status: finalStatus,
            apiError: query.error ?? queryResults.error,
            pivotDetails: queryResults.pivotDetails,
        };
    }, [canShowGroupedResults, mergeResults, query, queryResults]);

    const handleColumnOrderChange = useCallback(
        (order: string[]) => {
            dispatch(explorerActions.setColumnOrder(order));
        },
        [dispatch],
    );

    const { data: exploreData, isInitialLoading: isExploreLoading } =
        useExplore(activeTableName, {
            refetchOnMount: false,
        });
    const [isExpandModalOpened, setIsExpandModalOpened] = useState(false);
    const [expandData, setExpandData] = useState<{
        name: string;
        jsonObject: Record<string, unknown>;
    }>({
        name: 'unknown',
        jsonObject: {},
    });

    const handleCellExpand = (name: string, data: Record<string, unknown>) => {
        setExpandData({
            name: name,
            jsonObject: data,
        });
        setIsExpandModalOpened(true);
    };

    const itemsMap = useMemo(() => {
        if (mergeResults) return mergeResults.fields;
        return exploreData
            ? getItemMap(
                  exploreData,
                  additionalMetrics,
                  tableCalculations,
                  customDimensions,
              )
            : undefined;
    }, [
        mergeResults,
        exploreData,
        additionalMetrics,
        tableCalculations,
        customDimensions,
    ]);


    const getField = useCallback(
        (fieldId: string) => (itemsMap ? itemsMap[fieldId] : undefined),
        [itemsMap],
    );

    const getFieldLabel = useCallback(
        (fieldId: string | null | undefined) => {
            if (!fieldId) return undefined;


            const customLabel = columnProperties?.[fieldId]?.name;
            if (customLabel) return customLabel;


            if (!itemsMap || !(fieldId in itemsMap)) return undefined;

            const item = itemsMap[fieldId];
            if (isField(item)) {
                return item.label;
            }
            return getItemLabel(item);
        },
        [itemsMap, columnProperties],
    );





    const queryDimensions =
        mergeResults?.metricQuery.dimensions ??
        query.data?.metricQuery?.dimensions;
    const { hiddenDimensionFieldIds, hiddenMetricFieldIds } = useMemo(() => {
        if (!columnProperties) {
            return {
                hiddenDimensionFieldIds: undefined,
                hiddenMetricFieldIds: undefined,
            };
        }
        const dimensionSet = new Set(queryDimensions ?? []);
        const hiddenDims: string[] = [];
        const hiddenMets: string[] = [];
        for (const [fieldId, props] of Object.entries(columnProperties)) {
            if (props.visible === false) {
                if (dimensionSet.has(fieldId)) {
                    hiddenDims.push(fieldId);
                } else {
                    hiddenMets.push(fieldId);
                }
            }
        }
        return {
            hiddenDimensionFieldIds: hiddenDims,
            hiddenMetricFieldIds: hiddenMets,
        };
    }, [columnProperties, queryDimensions]);



    const pivotTableQuery = usePivotTableData({
        enabled: canShowGroupedResults && viewMode === ResultsViewMode.GROUPED,
        rows: groupedResultsData?.rows ?? [],
        pivotDetails: groupedResultsData?.pivotDetails,
        columnOrder: resultsColumnOrder,
        getField,
        getFieldLabel,
        columnLimit,
        parameters,
        hiddenDimensionFieldIds,
        hiddenMetricFieldIds,
    });

    const cellContextMenu = useCallback(
        (props: any) => (
            <CellContextMenu
                isEditMode={isEditMode}
                {...props}
                itemsMap={itemsMap}
                onExpand={handleCellExpand}
            />
        ),
        [isEditMode, itemsMap],
    );

    const IdleState: FC = useCallback(() => {
        const description =
            dimensions.length <= 0 ? (
                <> <ShuziBiText i18nKey="lightdash:ui_pick_one_or_more_a25aa768" />{' '}
                    <Text span c="blue.9" fz="sm" fw="bold"> <ShuziBiText i18nKey="lightdash:ui_dimensions_e27d8ba5" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_to_split_your_selected_metric_by_699f309a" /> </>
            ) : metrics.length <= 0 ? (
                <> <ShuziBiText i18nKey="lightdash:ui_pick_a_eb4eb528" />{' '}
                    <Text span c="yellow.9" fz="sm" fw="bold"> <ShuziBiText i18nKey="lightdash:ui_metric_87d62ee3" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_to_make_calculations_across_your_selected_dimensions_2308c5bc" /> </>
            ) : (
                <> <ShuziBiText i18nKey="lightdash:ui_run_query_to_view_your_results_and_visualize_them_as_a_chart_ef8ad93c" /> </>
            );

        return <EmptyStateNoTableData description={description} />;
    }, [dimensions.length, metrics.length]);

    const pagination = useMemo(
        () => ({
            show: true,
            showResultsTotal: true,
        }),
        [],
    );
    const footer = useMemo(
        () => ({
            show: totalsEnabledByDefault,
        }),
        [totalsEnabledByDefault],
    );

    if (!activeTableName) return <NoTableSelected />;

    if (columns.length === 0) return <EmptyStateNoColumns />;

    if (isExploreLoading) return <EmptyStateExploreLoading />;

    if (missingRequiredParameters && missingRequiredParameters.length > 0)
        return (
            <MissingRequiredParameters
                missingRequiredParameters={missingRequiredParameters}
            />
        );

    const showGroupedView =
        viewMode === ResultsViewMode.GROUPED && groupedResultsData;


    const renderGroupedView = () => {



        if (groupedResultsData?.apiError) {
            return (
                <Text c="red" ta="center">
                    {groupedResultsData.apiError.error?.message ||
                        'Error loading grouped results'}
                </Text>
            );
        }

        if (pivotTableQuery.isLoading || groupedResultsData?.isFetchingRows) {
            return (
                <Box
                    style={{
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        minHeight: 200,
                    }}
                >
                    <Loader />
                </Box>
            );
        }

        if (pivotTableQuery.error) {
            return (
                <Text c="red" ta="center"> <ShuziBiText i18nKey="lightdash:ui_error_loading_grouped_results_29c5c85f" />{' '}
                    {pivotTableQuery.error.message}
                </Text>
            );
        }

        if (!pivotTableQuery.data) {
            return <IdleState />;
        }

        return (
            <PivotTable
                data={pivotTableQuery.data}
                conditionalFormattings={[]}
                minMaxMap={undefined}
                hideRowNumbers={false}
                getFieldLabel={getFieldLabel}
                getField={getField}
                showSubtotals={false}
                isMinimal={false}
                parameters={parameters}
            />
        );
    };

    return (
        <TrackSection name={SectionName.RESULTS_TABLE}>
            <Box
                px="xs"
                py="lg"
                data-testid="results-table-container"


                data-tour-scope="manage:Explore"
                data-tour-step="1"
                data-tour-route="/projects/:projectUuid/tables/:tableName"
                data-tour-label="A query is a table, a metric and a dimension"
                data-tour-docs="get-started/explore-your-data.mdx#3-run-your-own-query:1"
                data-tour-return="none"
                data-tour-resultdocs="explore/explore-view.mdx#the-explore-page:li4"
            >
                {showGroupedView ? (


                    <Box
                        style={{
                            minHeight: 300,
                            maxHeight: 450,
                            overflow: 'auto',
                        }}
                    >
                        {renderGroupedView()}
                    </Box>
                ) : (

                    <Table
                        status={status}
                        errorDetail={apiError?.error}
                        data={rows || []}
                        totalRowsCount={totalRows || 0}
                        isFetchingRows={isFetchingRows}
                        fetchMoreRows={fetchMoreRows}
                        columns={columns}
                        columnOrder={resultsColumnOrder}
                        onColumnOrderChange={handleColumnOrderChange}
                        cellContextMenu={cellContextMenu}
                        headerContextMenu={
                            isEditMode ? ColumnHeaderContextMenu : undefined
                        }
                        loadingState={() => (
                            <ExploreLoadingState queryStatus={queryStatus} />
                        )}
                        idleState={IdleState}
                        pagination={pagination}
                        footer={footer}
                        showSubtotals={false}
                        columnProperties={columnProperties}
                    />
                )}

                <JsonViewerModal
                    heading={`Field: ${expandData.name}`}
                    jsonObject={expandData.jsonObject}
                    opened={isExpandModalOpened}
                    onClose={() => setIsExpandModalOpened(false)}
                />
            </Box>
        </TrackSection>
    );
});
