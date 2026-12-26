// @ts-nocheck
import {
    convertFormattedValue,
    getItemLabel,
    getMergeColumnTotals,
    isCustomDimension,
    isDimension,
    isField,
    isMetric,
    isNumericItem,
    isTableCalculation,
    itemsInMetricQuery,
    QueryHistoryStatus,
    type ColumnProperties,
    type ConditionalFormattingConfig,
    type ConditionalFormattingMinMaxMap,
    type ItemsMap,
    type MetricQuery,
    type ParametersValuesMap,
    type PivotConfig,
    type PivotData,
    type RowLimit,
    type TableChart,
} from '@lightdash/common';
import { createWorkerFactory, useWorker } from '@shopify/react-web-worker';
import isEqual from 'lodash/isEqual';
import uniq from 'lodash/uniq';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeTableFontSize } from '@/lightdash/adapter/table-display'; // SHUZI-PATCH
import { useMergeSafe } from '../../features/mergeQuery/context/useMerge';
import { canHaveWarehouseTotal } from '../../utils/canHaveWarehouseTotal';
import {
    useAsyncCalculateGrandTotal,
    useAsyncCalculateRowSubtotals,
    useAsyncCalculateRowTotal,
    useAsyncCalculateSubtotals,
    useAsyncCalculateTotal,
} from '../useAsyncCalculateTotal';
import { useProjectUuid } from '../useProjectUuid';
import { type InfiniteQueryResults } from '../useQueryResults';
import getDataAndColumns from './getDataAndColumns';
import {
    resolvePivotRowFieldIds,
    shouldDisableMetricsAsRows,
} from './pivotRows';

const createWorker = createWorkerFactory(
    () => import('@lightdash/common/src/pivot/pivotQueryResults'),
);

const useTableConfig = (
    tableChartConfig: TableChart | undefined,
    resultsData:
        | (InfiniteQueryResults & {
              metricQuery?: MetricQuery;
              fields?: ItemsMap;
              resolvedTimezone?: string;
          })
        | undefined,
    itemsMap: ItemsMap | undefined,
    columnOrder: string[],
    pivotDimensions: string[] | undefined,
    pivotRows: string[] | undefined,
    onPivotRowsChange?: (value: string[] | undefined) => void,
    invalidateCache?: boolean,
    parameters?: ParametersValuesMap,
) => {
    const [fontSize, setFontSize] = useState(() => normalizeTableFontSize(tableChartConfig?.fontSize)); // SHUZI-PATCH
    const [showColumnCalculation, setShowColumnCalculation] = useState<boolean>(
        !!tableChartConfig?.showColumnCalculation,
    );

    const [showRowCalculation, setShowRowCalculation] = useState<boolean>(
        !!tableChartConfig?.showRowCalculation,
    );

    const [conditionalFormattings, setConditionalFormattings] = useState<
        ConditionalFormattingConfig[]
    >(tableChartConfig?.conditionalFormattings ?? []);

    const [showTableNames, setShowTableNames] = useState<boolean>(
        tableChartConfig?.showTableNames ?? false,
    );
    const [showResultsTotal, setShowResultsTotal] = useState<boolean>(
        tableChartConfig?.showResultsTotal ?? false,
    );
    const [showSubtotals, setShowSubtotals] = useState<boolean>(
        tableChartConfig?.showSubtotals ?? false,
    );
    const [showSubtotalsExpanded, setShowSubtotalsExpanded] = useState<boolean>(
        tableChartConfig?.showSubtotalsExpanded ?? false,
    );
    const [showRowGrouping, setShowRowGrouping] = useState<boolean>(
        tableChartConfig?.showRowGrouping ?? false,
    );
    const [hideRowNumbers, setHideRowNumbers] = useState<boolean>(
        tableChartConfig?.hideRowNumbers === undefined
            ? false
            : tableChartConfig.hideRowNumbers,
    );

    const [metricsAsRows, setMetricsAsRows] = useState<boolean>(
        tableChartConfig?.metricsAsRows || false,
    );

    const [rowLimit, setRowLimit] = useState<RowLimit | undefined>(
        tableChartConfig?.rowLimit,
    );

    useEffect(() => {
        if (
            tableChartConfig?.showTableNames === undefined &&
            itemsMap !== undefined
        ) {
            const hasItemsFromMultipleTables =
                Object.values(itemsMap).reduce<string[]>((acc, item) => {
                    if (isField(item)) {
                        acc.push(item.table);
                    }
                    return uniq(acc);
                }, []).length > 0;
            if (hasItemsFromMultipleTables) {
                setShowTableNames(true);
            }
        }
    }, [itemsMap, tableChartConfig?.showTableNames]);

    const [columnProperties, setColumnProperties] = useState<
        Record<string, ColumnProperties>
    >(tableChartConfig?.columns === undefined ? {} : tableChartConfig?.columns);

    const selectedItemIds = useMemo(() => {
        return resultsData?.metricQuery
            ? itemsInMetricQuery(resultsData.metricQuery)
            : undefined;
    }, [resultsData?.metricQuery]);

    const rowFieldIds = useMemo(
        () =>
            resolvePivotRowFieldIds({
                selectedItemIds,
                itemsMap,
                pivotDimensions,
                columnOrder,
                pivotRows,
            }),
        [selectedItemIds, itemsMap, pivotDimensions, columnOrder, pivotRows],
    );

    const disableMetricsAsRows = shouldDisableMetricsAsRows({
        metricsAsRows,
        selectedItemIds: selectedItemIds?.filter(
            (fieldId) => columnProperties[fieldId]?.visible !== false,
        ),
        rowFieldIds,
        itemsMap,
    });
    const effectiveMetricsAsRows = metricsAsRows && !disableMetricsAsRows;

    useEffect(() => {
        if (disableMetricsAsRows) setMetricsAsRows(false);
    }, [disableMetricsAsRows]);

    const getFieldLabelDefault = useCallback(
        (fieldId: string | null | undefined) => {
            if (!fieldId || !itemsMap || !(fieldId in itemsMap))
                return undefined;

            const item = itemsMap[fieldId];

            if (isField(item) && !showTableNames) {
                return item.label;
            } else {
                return getItemLabel(item);
            }
        },
        [itemsMap, showTableNames],
    );

    const getFieldLabelOverride = useCallback(
        (fieldId: string | null | undefined) => {
            return fieldId ? columnProperties[fieldId]?.name : undefined;
        },
        [columnProperties],
    );

    const getField = useCallback(
        (fieldId: string) => itemsMap && itemsMap[fieldId],
        [itemsMap],
    );

    const getFieldLabel = useCallback(
        (fieldId: string | null | undefined) => {
            return (
                getFieldLabelOverride(fieldId) || getFieldLabelDefault(fieldId)
            );
        },
        [getFieldLabelOverride, getFieldLabelDefault],
    );

    const isColumnVisible = useCallback(
        (fieldId: string) => columnProperties[fieldId]?.visible ?? true,
        [columnProperties],
    );
    const isColumnFrozen = useCallback(
        (fieldId: string) => columnProperties[fieldId]?.frozen === true,
        [columnProperties],
    );

    const getColumnWidth = useCallback(
        (fieldId: string) => columnProperties[fieldId]?.width,
        [columnProperties],
    );

    const isPivotTableEnabled =
        resultsData?.metricQuery &&
        resultsData.metricQuery.metrics.length > 0 &&
        resultsData.rows.length &&
        pivotDimensions &&
        pivotDimensions.length > 0;




    const isPivotResultStale = useMemo(() => {
        const resultsPivotDimensions =
            resultsData?.pivotDetails?.groupByColumns?.map(
                (col) => col.reference,
            ) ?? [];



        const visiblePivotDimensions = (pivotDimensions ?? []).filter(
            isColumnVisible,
        );
        return !isEqual(visiblePivotDimensions, resultsPivotDimensions);
    }, [
        pivotDimensions,
        resultsData?.pivotDetails?.groupByColumns,
        isColumnVisible,
    ]);

    const dimensions = useMemo(() => {
        if (!itemsMap) return [];

        return columnOrder.filter((fieldId) => {
            const item = itemsMap[fieldId];
            return item && (isDimension(item) || isCustomDimension(item));
        });
    }, [columnOrder, itemsMap]);

    const numUnpivotedDimensions =
        dimensions.length - (pivotDimensions?.length || 0);




    const mergeResults = useMergeSafe()?.mergeResults ?? null;
    const isMerged = !!mergeResults;
    const mergeColumnTotals = useMemo(
        () =>
            mergeResults
                ? getMergeColumnTotals({
                      mergeQuery: mergeResults.mergeQuery,
                      fieldIds: mergeResults.columnOrder,
                      itemsMap: mergeResults.fields,
                  })
                : {},
        [mergeResults],
    );
    const canUseSubtotals = useMemo(
        () => numUnpivotedDimensions > 1 && !isMerged,
        [numUnpivotedDimensions, isMerged],
    );


    useEffect(() => {
        if (dimensions.length > 0 && numUnpivotedDimensions < 2)
            setShowSubtotals(false);
    }, [dimensions.length, numUnpivotedDimensions]);

    const projectUuid = useProjectUuid();


    const isInitialQueryReady =
        resultsData?.queryStatus === QueryHistoryStatus.READY;


    const hasTotalableColumns = useMemo(
        () =>
            columnOrder.some((fieldId) =>
                canHaveWarehouseTotal(itemsMap?.[fieldId]),
            ),
        [columnOrder, itemsMap],
    );
    const canFetchAsyncTotals =
        isInitialQueryReady &&
        !!resultsData?.queryUuid &&
        hasTotalableColumns &&
        !!tableChartConfig?.showColumnCalculation;
    const {
        data: asyncTotals,
        error: columnTotalsError,
        isFetching: isCalculatingColumnTotals,
    } = useAsyncCalculateTotal({
        projectUuid,
        sourceQueryUuid: resultsData?.queryUuid,
        enabled: canFetchAsyncTotals,
        invalidateCache,
    });





    const rowTotalIndexFieldIds = useMemo<string[]>(() => {
        const indexColumn = resultsData?.pivotDetails?.indexColumn;
        if (!indexColumn) return [];
        return Array.isArray(indexColumn)
            ? indexColumn.map((col) => col.reference)
            : [indexColumn.reference];
    }, [resultsData?.pivotDetails?.indexColumn]);
    const canFetchAsyncRowTotals =
        isInitialQueryReady &&
        !!resultsData?.queryUuid &&
        hasTotalableColumns &&
        !!tableChartConfig?.showRowCalculation &&
        !!resultsData?.pivotDetails;
    const {
        data: asyncRowTotals,
        error: rowTotalsError,
        isFetching: isCalculatingRowTotals,
    } = useAsyncCalculateRowTotal({
        projectUuid,
        sourceQueryUuid: resultsData?.queryUuid,
        indexFieldIds: rowTotalIndexFieldIds,
        enabled: canFetchAsyncRowTotals,
        invalidateCache,
    });

    const canFetchAsyncGrandTotals =
        isInitialQueryReady &&
        !!resultsData?.queryUuid &&
        hasTotalableColumns &&
        !!resultsData?.pivotDetails &&
        !!tableChartConfig?.showColumnCalculation &&
        !!tableChartConfig?.showRowCalculation;
    const {
        data: asyncGrandTotals,
        error: grandTotalsError,
        isFetching: isCalculatingGrandTotals,
    } = useAsyncCalculateGrandTotal({
        projectUuid,
        sourceQueryUuid: resultsData?.queryUuid,
        enabled: canFetchAsyncGrandTotals,
        invalidateCache,
    });

    const {
        data: groupedSubtotals,
        error: columnSubtotalsError,
        isFetching: isCalculatingSubtotals,
    } = useAsyncCalculateSubtotals({
        projectUuid,
        sourceQueryUuid: resultsData?.queryUuid,
        dimensions: resultsData?.metricQuery?.dimensions,
        columnOrder,
        pivotDimensions,
        enabled:
            isInitialQueryReady &&
            hasTotalableColumns &&
            showSubtotals &&
            canUseSubtotals,
        invalidateCache,
    });
    const {
        data: groupedRowSubtotals,
        error: rowSubtotalsError,
        isFetching: isCalculatingRowSubtotals,
    } = useAsyncCalculateRowSubtotals({
        projectUuid,
        sourceQueryUuid: resultsData?.queryUuid,
        dimensions: resultsData?.metricQuery?.dimensions,
        columnOrder,
        pivotDimensions,
        enabled:
            isInitialQueryReady &&
            hasTotalableColumns &&
            showSubtotals &&
            canUseSubtotals &&
            !!tableChartConfig?.showRowCalculation &&
            (pivotDimensions?.length ?? 0) > 0,
        invalidateCache,
    });

    const columns = useMemo(() => {
        if (!selectedItemIds || !itemsMap) {
            return [];
        }

        if (pivotDimensions && pivotDimensions.length > 0) {
            return [];
        }

        return getDataAndColumns({
            itemsMap,
            selectedItemIds,
            isColumnVisible,
            showTableNames,
            getFieldLabelOverride,
            isColumnFrozen,
            getColumnWidth,
            columnOrder,
            totals: asyncTotals,
            totalsLoading: isCalculatingColumnTotals,
            totalsError: columnTotalsError,
            isMergedResult:
                isMerged && !!tableChartConfig?.showColumnCalculation,
            mergeColumnTotals,
            groupedSubtotals,
            subtotalsLoading: isCalculatingSubtotals,
            subtotalsError: columnSubtotalsError,
            parameters,
        });
    }, [
        columnOrder,
        selectedItemIds,
        pivotDimensions,
        itemsMap,
        isColumnVisible,
        showTableNames,
        isColumnFrozen,
        getColumnWidth,
        getFieldLabelOverride,
        asyncTotals,
        isMerged,
        mergeColumnTotals,
        tableChartConfig?.showColumnCalculation,
        isCalculatingColumnTotals,
        columnTotalsError,
        groupedSubtotals,
        isCalculatingSubtotals,
        columnSubtotalsError,
        parameters,
    ]);
    const worker = useWorker(createWorker);
    const [pivotTableData, setPivotTableData] = useState<{
        loading: boolean;
        data: PivotData | undefined;
        error: undefined | string;
    }>({
        loading: false,
        data: undefined,
        error: undefined,
    });
    const pivotWorkerRequestIdRef = useRef(0);

    const pivotWorkerInput = useMemo(() => {
        if (
            !pivotDimensions ||
            pivotDimensions.length === 0 ||
            !resultsData?.metricQuery ||
            resultsData.rows.length === 0
        ) {
            return null;
        }

        const hiddenMetricFieldIds = selectedItemIds?.filter((fieldId) => {
            const field = getField(fieldId);

            return (
                !isColumnVisible(fieldId) &&
                field &&
                ((isField(field) && isMetric(field)) ||
                    isTableCalculation(field))
            );
        });

        const hiddenDimensionFieldIds = selectedItemIds?.filter((fieldId) => {
            const field = getField(fieldId);
            if (!field || isColumnVisible(fieldId)) return false;


            return (
                (isField(field) && isDimension(field)) ||
                isCustomDimension(field)
            );
        });

        const pivotConfig: PivotConfig = {
            pivotDimensions,
            metricsAsRows: effectiveMetricsAsRows,
            rowFieldIds,
            columnOrder,
            hiddenMetricFieldIds,
            hiddenDimensionFieldIds,
            columnTotals: tableChartConfig?.showColumnCalculation,
            rowTotals: tableChartConfig?.showRowCalculation,
        };

        if (!resultsData.pivotDetails) {
            return null;
        }

        return {
            rows: resultsData.rows,
            pivotDetails: resultsData.pivotDetails,
            pivotConfig,
            getField,
            getFieldLabel,
            groupedSubtotals,
            groupedRowSubtotals,
            warehouseRowTotals: asyncRowTotals,
            warehouseColumnTotals: asyncTotals,
            warehouseGrandTotals: asyncGrandTotals,
            parameters,
        };
    }, [
        pivotDimensions,
        resultsData?.metricQuery,
        resultsData?.rows,
        resultsData?.pivotDetails,
        effectiveMetricsAsRows,
        rowFieldIds,
        columnOrder,
        selectedItemIds,
        getField,
        getFieldLabel,
        isColumnVisible,
        tableChartConfig?.showColumnCalculation,
        tableChartConfig?.showRowCalculation,
        groupedSubtotals,
        groupedRowSubtotals,
        asyncRowTotals,
        asyncTotals,
        asyncGrandTotals,
        parameters,
    ]);

    useEffect(() => {
        const currentRequestId = ++pivotWorkerRequestIdRef.current;

        if (!pivotWorkerInput) {
            setPivotTableData((prevState) => {
                if (
                    !prevState.loading &&
                    prevState.data === undefined &&
                    prevState.error === undefined
                ) {
                    return prevState;
                }
                return {
                    loading: false,
                    data: undefined,
                    error: undefined,
                };
            });
            return;
        }

        setPivotTableData((prevState) => ({
            ...prevState,
            loading: true,
            error: undefined,
        }));

        worker
            .convertSqlPivotedRowsToPivotData(pivotWorkerInput)
            .then((data) => {
                if (currentRequestId === pivotWorkerRequestIdRef.current) {
                    setPivotTableData({
                        loading: false,
                        data,
                        error: undefined,
                    });
                }
            })
            .catch((e) => {
                if (currentRequestId === pivotWorkerRequestIdRef.current) {
                    setPivotTableData({
                        loading: false,
                        data: undefined,
                        error: e.message,
                    });
                }
            });
    }, [worker, pivotWorkerInput]);


    useEffect(() => {
        if (Object.keys(columnProperties).length > 0 && selectedItemIds) {
            const newColumnProperties = Object.keys(columnProperties).reduce<
                Record<string, ColumnProperties>
            >(
                (acc, field) =>
                    selectedItemIds.includes(field)
                        ? {
                              ...acc,
                              [field]: columnProperties[field],
                          }
                        : acc,
                {},
            );

            if (
                Object.keys(columnProperties).length !==
                Object.keys(newColumnProperties).length
            ) {
                setColumnProperties(newColumnProperties);
            }
        }
    }, [selectedItemIds, columnProperties]);

    const updateColumnProperty = useCallback(
        (field: string, properties: Partial<ColumnProperties>) => {


            setColumnProperties((prev) => ({
                ...prev,
                [field]:
                    field in prev
                        ? { ...prev[field], ...properties }
                        : { ...properties },
            }));
        },
        [],
    );

    const handleSetConditionalFormattings = useCallback(
        (configs: ConditionalFormattingConfig[]) => {
            setConditionalFormattings(configs);
        },
        [],
    );

    const prevMinMaxQueryUuidRef = useRef<string | undefined>(undefined);
    const prevMinMaxFieldsRef = useRef<string>('');
    const cachedMinMaxMapRef = useRef<
        ConditionalFormattingMinMaxMap | undefined
    >(undefined);

    const minMaxMap = useMemo(() => {
        if (!itemsMap || !resultsData || resultsData.rows.length === 0) {
            return undefined;
        }


        const fieldsNeedingMinMax = new Set<string>();

        conditionalFormattings?.forEach((config) => {
            if (config.target) {
                fieldsNeedingMinMax.add(config.target.fieldId);
            }
        });

        Object.entries(columnProperties).forEach(([fieldId, props]) => {
            if (props.displayStyle === 'bar') {
                fieldsNeedingMinMax.add(fieldId);
            }
        });

        if (fieldsNeedingMinMax.size === 0) {
            prevMinMaxQueryUuidRef.current = resultsData.queryUuid;
            prevMinMaxFieldsRef.current = '';
            cachedMinMaxMapRef.current = undefined;
            return undefined;
        }


        const currentQueryUuid = resultsData.queryUuid;
        const currentFieldsKey = Array.from(fieldsNeedingMinMax)
            .sort()
            .join(',');

        if (
            currentQueryUuid &&
            currentQueryUuid === prevMinMaxQueryUuidRef.current &&
            currentFieldsKey === prevMinMaxFieldsRef.current &&
            cachedMinMaxMapRef.current !== undefined
        ) {
            return cachedMinMaxMapRef.current;
        }




        const fieldColumnMapping = new Map<string, string[]>();

        for (const fieldId of fieldsNeedingMinMax) {
            if (!isColumnVisible(fieldId)) continue;

            const field = itemsMap[fieldId];
            if (!field || !isNumericItem(field)) continue;

            if (!resultsData.pivotDetails) {
                fieldColumnMapping.set(fieldId, [fieldId]);
            } else {
                const pivotColumnNames = resultsData.pivotDetails.valuesColumns
                    .filter((col) => col.referenceField === fieldId)
                    .map((col) => col.pivotColumnName);
                if (pivotColumnNames.length > 0) {
                    fieldColumnMapping.set(fieldId, pivotColumnNames);
                }
            }
        }

        if (fieldColumnMapping.size === 0) {
            prevMinMaxQueryUuidRef.current = currentQueryUuid;
            prevMinMaxFieldsRef.current = currentFieldsKey;
            cachedMinMaxMapRef.current = undefined;
            return undefined;
        }


        const fieldValues = new Map<string, number[]>();
        for (const fieldId of fieldColumnMapping.keys()) {
            fieldValues.set(fieldId, []);
        }

        for (const row of resultsData.rows) {
            for (const [fieldId, columnNames] of fieldColumnMapping.entries()) {
                const values = fieldValues.get(fieldId) ?? [];
                const field = itemsMap[fieldId];

                for (const columnName of columnNames) {
                    const rawValue = row[columnName]?.value?.raw;
                    if (
                        rawValue !== undefined &&
                        rawValue !== null &&
                        rawValue !== ''
                    ) {
                        const numValue = Number(rawValue);
                        if (!Number.isNaN(numValue)) {
                            values.push(convertFormattedValue(numValue, field));
                        }
                    }
                }


                fieldValues.set(fieldId, values);
            }
        }


        const result: ConditionalFormattingMinMaxMap = {};
        for (const [fieldId, values] of fieldValues.entries()) {
            if (values.length > 0) {
                result[fieldId] = {
                    min: Math.min(...values),
                    max: Math.max(...values),
                };
            }
        }

        const finalResult = Object.keys(result).length > 0 ? result : undefined;


        prevMinMaxQueryUuidRef.current = currentQueryUuid;
        prevMinMaxFieldsRef.current = currentFieldsKey;
        cachedMinMaxMapRef.current = finalResult;

        return finalResult;
    }, [
        conditionalFormattings,
        columnProperties,
        isColumnVisible,
        itemsMap,
        resultsData,
    ]);

    const exposedColumnProperties = columnProperties;

    const validConfig: TableChart = useMemo(
        () => ({
            fontSize: normalizeTableFontSize(fontSize), // SHUZI-PATCH
            showColumnCalculation,
            showRowCalculation,
            showTableNames,
            showResultsTotal,
            showSubtotals,
            showSubtotalsExpanded,
            showRowGrouping,
            columns: columnProperties,
            hideRowNumbers,
            conditionalFormattings,
            metricsAsRows: effectiveMetricsAsRows,
            rowLimit,
        }),
        [
            showColumnCalculation,
            fontSize, // SHUZI-PATCH
            showRowCalculation,
            hideRowNumbers,
            showTableNames,
            showResultsTotal,
            showSubtotals,
            showSubtotalsExpanded,
            showRowGrouping,
            columnProperties,
            conditionalFormattings,
            effectiveMetricsAsRows,
            rowLimit,
        ],
    );

    return useMemo(
        () => ({
            selectedItemIds,
            columnOrder,
            validConfig,
            fontSize, setFontSize, // SHUZI-PATCH
            showColumnCalculation,
            setShowColumnCalculation,
            showRowCalculation,
            setShowRowCalculation,
            showTableNames,
            setShowTableNames,
            hideRowNumbers,
            setHideRowNumbers,
            showResultsTotal,
            setShowResultsTotal,
            showSubtotals,
            setShowSubtotals,
            showSubtotalsExpanded,
            setShowSubtotalsExpanded,
            showRowGrouping,
            setShowRowGrouping,

            columnProperties: exposedColumnProperties,
            setColumnProperties,
            updateColumnProperty,
            columns,
            getFieldLabelOverride,
            getFieldLabelDefault,
            getFieldLabel,
            getField,
            isColumnVisible,
            isColumnFrozen,
            minMaxMap,
            conditionalFormattings,
            onSetConditionalFormattings: handleSetConditionalFormattings,
            pivotTableData,
            metricsAsRows: effectiveMetricsAsRows,
            setMetricsAsRows,
            rowFieldIds,
            configuredRowFieldIds: pivotRows,
            setRowFieldIds: onPivotRowsChange,
            isPivotTableEnabled,
            isPivotResultStale,
            canUseSubtotals,
            groupedSubtotals,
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
            rowLimit,
            setRowLimit,
        }),
        [
            selectedItemIds,
            columnOrder,
            validConfig,
            fontSize, setFontSize, // SHUZI-PATCH
            showColumnCalculation,
            setShowColumnCalculation,
            showRowCalculation,
            setShowRowCalculation,
            showTableNames,
            setShowTableNames,
            hideRowNumbers,
            setHideRowNumbers,
            showResultsTotal,
            setShowResultsTotal,
            showSubtotals,
            setShowSubtotals,
            showSubtotalsExpanded,
            setShowSubtotalsExpanded,
            showRowGrouping,
            setShowRowGrouping,

            exposedColumnProperties,
            setColumnProperties,
            updateColumnProperty,
            columns,
            getFieldLabelOverride,
            getFieldLabelDefault,
            getFieldLabel,
            getField,
            isColumnVisible,
            isColumnFrozen,
            minMaxMap,
            conditionalFormattings,
            handleSetConditionalFormattings,
            pivotTableData,
            effectiveMetricsAsRows,
            setMetricsAsRows,
            rowFieldIds,
            pivotRows,
            onPivotRowsChange,
            isPivotTableEnabled,
            isPivotResultStale,
            canUseSubtotals,
            groupedSubtotals,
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
            rowLimit,
            setRowLimit,
        ],
    );
};

export default useTableConfig;
