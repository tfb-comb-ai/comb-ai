// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Box, Flex, Text, Button } from '@mantine/core';
import { IconAlertCircle, IconRefresh, IconTable } from '@tabler/icons-react';
import { useCallback, useContext, useEffect, useMemo, useRef, type FC } from 'react';
import { ReactReduxContext } from 'react-redux'; // SHUZI-PATCH
import { explorerActions } from '../../features/explorer/store/explorerSlice'; // SHUZI-PATCH
import {
    isChunkLoadError,
    triggerChunkErrorReload,
} from '../../features/chunkErrorHandler';
import { computeLimitedRowCount, sliceRows } from '../../utils/sliceRows';
import LoadingChart from '../common/LoadingChart';
import PivotTable from '../common/PivotTable';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';
import Table from '../common/Table';
import { ResultCount } from '../common/Table/TablePagination';
import {
    type CellContextMenuProps,
    type HeaderProps,
} from '../common/Table/types';
import { isTableVisualizationConfig } from '../LightdashVisualization/types';
import { useVisualizationContext } from '../LightdashVisualization/useVisualizationContext';
import CellContextMenu from './CellContextMenu';
import DashboardCellContextMenu from './DashboardCellContextMenu';
import DashboardHeaderContextMenu from './DashboardHeaderContextMenu';
import ExplorerPivotTable from './ExplorerPivotTable';
import MinimalCellContextMenu from './MinimalCellContextMenu';
import PivotRerunState from './PivotRerunState';
import { TableDisplayProvider } from '@/lightdash/adapter/table-display-context'; // SHUZI-PATCH

const noop = () => undefined;

type SimpleTableProps = {
    isDashboard: boolean;
    tileUuid?: string;
    className?: string;
    $shouldExpand?: boolean;
    minimal?: boolean;
    onScreenshotReady?: () => void;
    onScreenshotError?: () => void;
    enableContextMenu?: boolean;
};

const SimpleTable: FC<SimpleTableProps> = ({
    isDashboard,
    tileUuid,
    className,
    $shouldExpand,
    minimal = false,
    onScreenshotReady,
    onScreenshotError,
    enableContextMenu = true,
    ...rest
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const {
        columnOrder,
        itemsMap,
        visualizationConfig,
        resultsData,
        isLoading,
        isEditMode,
        parameters,
        hasExplorerStore,
    } = useVisualizationContext();

    const hasSignaledScreenshotReady = useRef(false);

    const rowLimit = isTableVisualizationConfig(visualizationConfig)
        ? visualizationConfig.chartConfig.rowLimit
        : undefined;

    const needsAllRows =
        rowLimit != null &&
        rowLimit.count > 0 &&
        (rowLimit.direction === 'last' || rowLimit.mode === 'hide');

    const shouldPaginateResults = useMemo(() => {
        if (needsAllRows) return false;
        return Boolean(
            !resultsData ||
            !isTableVisualizationConfig(visualizationConfig) ||

            (!visualizationConfig.chartConfig.showSubtotals &&
                !visualizationConfig.chartConfig.pivotTableData?.data),
        );
    }, [needsAllRows, resultsData, visualizationConfig]);

    const loadResultsStatus = useMemo(() => {
        if (!resultsData) {
            return 'loading';
        }

        if (
            !isLoading &&
            resultsData.rows.length === 0 &&
            !resultsData.hasFetchedAllRows
        ) {
            return 'idle';
        }



        const isSuccess = shouldPaginateResults
            ? resultsData.rows.length > 0 || resultsData.hasFetchedAllRows
            : resultsData.hasFetchedAllRows;

        return isSuccess ? 'success' : 'loading';
    }, [resultsData, shouldPaginateResults, isLoading]);

    useEffect(() => {
        if (hasSignaledScreenshotReady.current) return;
        if (!onScreenshotReady && !onScreenshotError) return;
        if (!isTableVisualizationConfig(visualizationConfig)) return;

        const {
            pivotTableData,
            isPivotTableEnabled,
            isCalculatingColumnTotals,
            isCalculatingRowTotals,
            isCalculatingRowSubtotals,
            isCalculatingGrandTotals,
            isCalculatingSubtotals,
        } = visualizationConfig.chartConfig;
        const isCalculatingAnyTotals =
            isCalculatingColumnTotals ||
            isCalculatingRowTotals ||
            isCalculatingRowSubtotals ||
            isCalculatingGrandTotals ||
            isCalculatingSubtotals;

        if (pivotTableData.error) {
            onScreenshotError?.();
            hasSignaledScreenshotReady.current = true;
            return;
        }

        if (isPivotTableEnabled) {
            if (
                pivotTableData.data &&
                resultsData?.hasFetchedAllRows &&
                !isCalculatingAnyTotals
            ) {
                onScreenshotReady?.();
                hasSignaledScreenshotReady.current = true;
            }
            return;
        }


        if (loadResultsStatus === 'success' || loadResultsStatus === 'idle') {
            onScreenshotReady?.();
            hasSignaledScreenshotReady.current = true;
        }
    }, [
        visualizationConfig,
        loadResultsStatus,
        resultsData?.hasFetchedAllRows,
        onScreenshotReady,
        onScreenshotError,
    ]);

    const showColumnCalculation = useMemo(() => {
        if (!isTableVisualizationConfig(visualizationConfig)) {
            return undefined;
        }

        return visualizationConfig.chartConfig.showColumnCalculation;
    }, [visualizationConfig]);

    const pagination = useMemo(() => {
        return {
            show: showColumnCalculation,
        };
    }, [showColumnCalculation]);

    const headerContextMenu = useCallback<
        FC<React.PropsWithChildren<HeaderProps>>
    >(
        (props) => {
            if (isDashboard && tileUuid)
                return (
                    <DashboardHeaderContextMenu
                        {...props}
                        tileUuid={tileUuid}
                    />
                );
            return null;
        },
        [isDashboard, tileUuid],
    );

    const cellContextMenu = useCallback<
        FC<React.PropsWithChildren<CellContextMenuProps>>
    >(
        (props) => {
            if (minimal) {
                return <MinimalCellContextMenu {...props} />;
            }
            if (isDashboard && tileUuid) {
                return (
                    <DashboardCellContextMenu {...props} itemsMap={itemsMap} />
                );
            }
            return <CellContextMenu {...props} />;
        },
        [isDashboard, itemsMap, minimal, tileUuid],
    );

    const DashboardEmptyState = useCallback(() => {
        return (
            <SuboptimalState
                icon={IconTable}
                title={shuziBiTranslate("lightdash:ui_no_results_1b9a482c")}
                description={shuziBiTranslate("lightdash:ui_this_query_ran_successfully_but_returned_no_results_dd205c3d")}
            />
        );
    }, [shuziBiLocale]);

    useEffect(() => {
        if (shouldPaginateResults) return;


        resultsData?.setFetchAll(true);
    }, [shouldPaginateResults, resultsData]);

    const tableColumns = useMemo(() => {
        return isTableVisualizationConfig(visualizationConfig)
            ? visualizationConfig.chartConfig.columns
            : [];
    }, [visualizationConfig]);

    // SHUZI-PATCH


    const shuziRedux = useContext(ReactReduxContext); // SHUZI-PATCH
    const shuziCanReorder = // SHUZI-PATCH
        !isDashboard && isEditMode !== false && hasExplorerStore !== false && !!shuziRedux; // SHUZI-PATCH
    const shuziColumns = useMemo( // SHUZI-PATCH
        () => // SHUZI-PATCH
            shuziCanReorder // SHUZI-PATCH
                ? tableColumns.map((column) => ({ ...column, meta: { ...column.meta, draggable: true } })) // SHUZI-PATCH
                : tableColumns, // SHUZI-PATCH
        [shuziCanReorder, tableColumns], // SHUZI-PATCH
    ); // SHUZI-PATCH

    const slicedRows = useMemo(
        () => sliceRows(resultsData?.rows || [], rowLimit),
        [resultsData?.rows, rowLimit],
    );

    const totalRowsCount = useMemo(
        () => computeLimitedRowCount(resultsData?.totalResults || 0, rowLimit),
        [resultsData?.totalResults, rowLimit],
    );

    if (!isTableVisualizationConfig(visualizationConfig)) return null;

    const {
        conditionalFormattings,
        minMaxMap,
        hideRowNumbers,
        pivotTableData,
        isPivotTableEnabled,
        isPivotResultStale,
        getFieldLabel,
        getField,
        showResultsTotal,
        showSubtotals,
        showSubtotalsExpanded,
        showRowGrouping,
        updateColumnProperty,
        columnTotalsError,
        rowTotalsError,
        grandTotalsError,
        columnSubtotalsError,
        rowSubtotalsError,
        isCalculatingColumnTotals,
        isCalculatingRowTotals,
        isCalculatingRowSubtotals,
        isCalculatingGrandTotals,
        isCalculatingSubtotals,
    } = visualizationConfig.chartConfig;

    const onColumnWidthChange =
        !isDashboard && isEditMode !== false
            ? (fieldId: string, width: number) => {
                  updateColumnProperty(fieldId, { width });
              }
            : undefined;

    if (pivotTableData.error) {
        const isWorkerFetchError = isChunkLoadError(pivotTableData.error);
        if (isWorkerFetchError) {
            return (
                <SuboptimalState
                    icon={IconAlertCircle}
                    title={shuziBiTranslate("lightdash:ui_application_update_required_c07c2fd7")}
                    description={
                        <Box>
                            <Text mb="xs"> <ShuziBiText i18nKey="lightdash:ui_refresh_your_browser_to_load_the_latest_version_and_display_this_visualization_correctly_77b0a0b1" /> </Text>
                            <Text size="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_if_this_persists_after_refreshing_contact_support_acee894d" /> </Text>
                        </Box>
                    }
                    action={
                        <Button
                            variant="default"
                            size={'xs'}
                            leftSection={<IconRefresh size={16} />}
                            onClick={triggerChunkErrorReload}
                        > <ShuziBiText i18nKey="lightdash:ui_refresh_page_dd190884" /> </Button>
                    }
                />
            );
        }
        return (
            <SuboptimalState
                title={shuziBiTranslate("lightdash:ui_results_not_available_335dd608")}
                description={pivotTableData.error}
                icon={IconAlertCircle}
            />
        );
    }




    if (
        isPivotTableEnabled &&
        isPivotResultStale &&
        !isDashboard &&
        isEditMode &&
        !isLoading
    ) {
        return <PivotRerunState />;
    }

    if (pivotTableData.loading || pivotTableData.data) {
        return (
            <TableDisplayProvider fontSize={visualizationConfig.chartConfig.fontSize}> {/* SHUZI-PATCH */}
            <Box
                p={isDashboard ? 0 : 'xs'}
                pb={showResultsTotal ? 'xl' : 0} // SHUZI-PATCH
                miw="100%"
                h="100%"
            >
                {pivotTableData.data && resultsData?.hasFetchedAllRows ? (
                    <>
                        {hasExplorerStore && !isDashboard ? (
                            <ExplorerPivotTable
                                className={className}
                                data={pivotTableData.data}
                                isMinimal={minimal}
                                enableContextMenu={enableContextMenu}
                                isDashboard={isDashboard}
                                conditionalFormattings={conditionalFormattings}
                                minMaxMap={minMaxMap}
                                getFieldLabel={getFieldLabel}
                                getField={getField}
                                hideRowNumbers={hideRowNumbers}
                                showSubtotals={showSubtotals}
                                showSubtotalsExpanded={showSubtotalsExpanded}
                                showRowGrouping={showRowGrouping}
                                columnProperties={
                                    visualizationConfig.chartConfig
                                        .columnProperties
                                }
                                onColumnWidthChange={onColumnWidthChange}
                                parameters={parameters}
                                isColumnTotalsLoading={
                                    isCalculatingColumnTotals
                                }
                                columnTotalsError={columnTotalsError}
                                rowTotalsError={rowTotalsError}
                                grandTotalsError={grandTotalsError}
                                columnSubtotalsError={columnSubtotalsError}
                                rowSubtotalsError={rowSubtotalsError}
                                isRowTotalsLoading={isCalculatingRowTotals}
                                isRowSubtotalsLoading={
                                    isCalculatingRowSubtotals
                                }
                                isGrandTotalsLoading={isCalculatingGrandTotals}
                                isSubtotalsLoading={isCalculatingSubtotals}
                                {...rest}
                            />
                        ) : (
                            <PivotTable
                                className={className}
                                data={pivotTableData.data}
                                isMinimal={minimal}
                                enableContextMenu={enableContextMenu}
                                isDashboard={isDashboard}
                                conditionalFormattings={conditionalFormattings}
                                minMaxMap={minMaxMap}
                                getFieldLabel={getFieldLabel}
                                getField={getField}
                                hideRowNumbers={hideRowNumbers}
                                showSubtotals={showSubtotals}
                                showSubtotalsExpanded={showSubtotalsExpanded}
                                showRowGrouping={showRowGrouping}
                                columnProperties={
                                    visualizationConfig.chartConfig
                                        .columnProperties
                                }
                                onColumnWidthChange={onColumnWidthChange}
                                parameters={parameters}
                                isColumnTotalsLoading={
                                    isCalculatingColumnTotals
                                }
                                columnTotalsError={columnTotalsError}
                                rowTotalsError={rowTotalsError}
                                grandTotalsError={grandTotalsError}
                                columnSubtotalsError={columnSubtotalsError}
                                rowSubtotalsError={rowSubtotalsError}
                                isRowTotalsLoading={isCalculatingRowTotals}
                                isRowSubtotalsLoading={
                                    isCalculatingRowSubtotals
                                }
                                isGrandTotalsLoading={isCalculatingGrandTotals}
                                isSubtotalsLoading={isCalculatingSubtotals}
                                {...rest}
                            />
                        )}
                        {showResultsTotal && (
                            <Flex justify="flex-end" pt="xxs" align="center">
                                <ResultCount
                                    count={pivotTableData.data.rowsCount}
                                />
                            </Flex>
                        )}
                    </>
                ) : (
                    <LoadingChart />
                )}
            </Box>
            </TableDisplayProvider> // SHUZI-PATCH
        );
    }

    return (
        <TableDisplayProvider fontSize={visualizationConfig.chartConfig.fontSize}> {/* SHUZI-PATCH */}
        <Box p={isDashboard ? 0 : 'xs'} pb={showResultsTotal ? 'md' : 0} miw="100%" h="100%"> {/* SHUZI-PATCH */}
            <Table
                isDashboard={isDashboard}
                minimal={minimal}
                $shouldExpand={$shouldExpand}
                className={className}
                status={loadResultsStatus}
                data={slicedRows}
                totalRowsCount={totalRowsCount}
                isFetchingRows={!!resultsData?.isFetchingRows}
                loadingState={() => <LoadingChart />}
                emptyState={isDashboard ? DashboardEmptyState : undefined}
                fetchMoreRows={resultsData?.fetchMoreRows || noop}
                columns={shuziColumns} // SHUZI-PATCH
                onColumnOrderChange={ // SHUZI-PATCH
                    shuziCanReorder && shuziRedux // SHUZI-PATCH
                        ? (order: string[]) => shuziRedux.store.dispatch(explorerActions.setColumnOrder(order)) // SHUZI-PATCH
                        : undefined // SHUZI-PATCH
                } // SHUZI-PATCH
                columnOrder={columnOrder}
                hideRowNumbers={hideRowNumbers}
                showColumnCalculation={showColumnCalculation}
                showSubtotals={showSubtotals}
                showSubtotalsExpanded={showSubtotalsExpanded}
                showRowGrouping={showRowGrouping}
                conditionalFormattings={conditionalFormattings}
                minMaxMap={minMaxMap}
                onColumnWidthChange={onColumnWidthChange}
                columnProperties={
                    visualizationConfig.chartConfig.columnProperties
                }
                footer={pagination}
                headerContextMenu={
                    enableContextMenu ? headerContextMenu : undefined
                }
                cellContextMenu={
                    enableContextMenu ? cellContextMenu : undefined
                }
                pagination={{ showResultsTotal }}
                {...rest}
            />
        </Box>
        </TableDisplayProvider> // SHUZI-PATCH
    );
};

export default SimpleTable;
