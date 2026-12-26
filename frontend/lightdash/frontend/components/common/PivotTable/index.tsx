// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ConditionalFormattingColorApplyTo,
    FieldType,
    formatItemValue,
    getConditionalFormattingColor,
    getConditionalFormattingConfig,
    getConditionalFormattingDescription,
    getConditionalFormattingTextStyle,
    getRowConditionalFormattingColor,
    getRowConditionalFormattingConfig,
    getItemId,
    getPivotRowContextKey,
    isDimension,
    isField,
    isHexCodeColor,
    isNumericItem,
    type ColumnProperties,
    type ConditionalFormattingColorRange,
    type ConditionalFormattingConfig,
    type ConditionalFormattingMinMax,
    type ConditionalFormattingMinMaxMap,
    type ConditionalFormattingRowFields,
    type ItemsMap,
    type ParametersValuesMap,
    type PivotData,
    type ResultRow,
    type ResultValue,
    type SortField,
} from '@lightdash/common';
import {
    Box,
    Group,
    Menu,
    Skeleton,
    type BoxProps,
    Text,
    Button,
    useComputedColorScheme,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import {
    flexRender,
    getCoreRowModel,
    getExpandedRowModel,
    useReactTable,
    type ExpandedState,
    type GroupingState,
    type Row,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import isEqual from 'lodash/isEqual';
import last from 'lodash/last';
import { readableColor } from 'polished';
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type FC,
} from 'react';
import {
    findMatchingSubtotal,
    getGroupingValuesAndSubtotalKey,
    getRowSubtotalValue,
    getSubtotalValueFromGroup,
} from '../../../hooks/tableVisualization/getDataAndColumns';
import {
    formatCellContent,
    getFormattedValueCell,
} from '../../../hooks/useColumns';
import { canHaveWarehouseTotal } from '../../../utils/canHaveWarehouseTotal';
import {
    getColorFromRange,
    transformColorsForDarkMode,
} from '../../../utils/colorUtils';
import {
    getMetricLabelHeaderRowIndex,
    getPivotColumnIdentities,
} from '../../../utils/pivotColumnIdentity';
import { getSortIcon } from '../../../utils/sortUtils';
import { buildTemplatedUrlRowContext } from '../../Explorer/ResultsCard/templatedUrlRowContext';
import { getConditionalRuleLabelFromItem } from '../Filters/FilterInputs/utils';
import Table from '../LightTable';
import { useTableDisplay } from '@/lightdash/adapter/table-display-context'; // SHUZI-PATCH
import MantineIcon from '../MantineIcon';
import { ROW_NUMBER_COLUMN_ID } from '../Table/constants';
import { getGroupedRowModelLightdash } from '../Table/getGroupedRowModelLightdash';
import TotalCalculationErrorCell from '../Table/TotalCalculationErrorCell';
import { columnHelper, type TableColumn } from '../Table/types';
import { useColumnResize } from '../Table/useColumnResize';
import { countSubRows } from '../Table/utils';
import {
    getFrozenColumnLayout,
    type FrozenColumnEntry,
} from './getFrozenColumnLayout';
import {
    getMetricsAsRowsMetricIds,
    projectMetricsAsRowsSubtotalRenderRows,
} from './getMetricsAsRowsSubtotalRenderRows';
import { getPivotCellInteractionProps } from './getPivotCellInteractionProps';
import { getGroupedDimColumnIds, getRowSpanMerges } from './getRowSpanMerges';
import {
    collectPivotBodyRowValues,
    collectPivotHeaderRowValues,
} from './getTemplatedUrlRowValues';
import { collectPivotUnderlyingValues } from './getUnderlyingFieldValues';
import pivotStyles from './PivotTable.module.css';
import TotalCellMenu from './TotalCellMenu';
import ValueCellMenu from './ValueCellMenu';

const MIN_AUTO_COL_WIDTH = 50;

const getStickyCellProps = (frozen: FrozenColumnEntry | undefined) => {
    if (!frozen) return {};
    return {
        className: `${pivotStyles.stickyColumn}${
            frozen.isLast ? ` ${pivotStyles.stickyColumnLast}` : ''
        }`,
        style: { left: frozen.left },
    };
};

const getStickyHeaderProps = (frozen: FrozenColumnEntry | undefined) => {
    if (!frozen) return {};
    return {
        className: `${pivotStyles.stickyColumn} ${pivotStyles.stickyHeaderColumn}${
            frozen.isLast ? ` ${pivotStyles.stickyColumnLast}` : ''
        }`,
        style: { left: frozen.left },
    };
};

type MenuCallbackProps = {
    isOpen: boolean;
    onClose: () => void;
    onCopy: () => void;
};

type RenderCallback = () => React.ReactNode;

const rowColumn: TableColumn = {
    id: ROW_NUMBER_COLUMN_ID,
    cell: (props) => props.row.index + 1,
    enableGrouping: false,
};

const allPivotedSpacerColumn: TableColumn = {
    id: 'all-pivoted-spacer',
    cell: () => null,
    enableGrouping: false,
};

const VirtualizedArea: FC<{
    cellCount: number;
    height: number;
}> = ({ cellCount, height }) => {
    return (
        <Table.Row index={-1}>
            {[...Array(cellCount)].map((_, index) => (
                <Table.Cell key={index} h={height} />
            ))}
        </Table.Row>
    );
};

type IndexDimension = { fieldId: string; value: unknown };

const extractIndexDimensions = (
    indexValueRow: PivotData['indexValues'][number],
): IndexDimension[] =>
    indexValueRow
        .filter((v) => v.type === 'value')
        .map((v) => ({
            fieldId: v.fieldId,
            value: 'value' in v ? v.value?.raw : undefined,
        }));

type PivotTableProps = BoxProps &
    React.RefAttributes<HTMLTableElement> & {
        data: PivotData;
        conditionalFormattings: ConditionalFormattingConfig[];
        minMaxMap: ConditionalFormattingMinMaxMap | undefined;
        hideRowNumbers: boolean;
        getFieldLabel: (fieldId: string) => string | undefined;
        getField: (fieldId: string) => ItemsMap[string] | undefined;
        showSubtotals?: boolean;
        showSubtotalsExpanded?: boolean;





        showRowGrouping?: boolean;

        isColumnTotalsLoading?: boolean;

        columnTotalsError?: unknown;

        rowTotalsError?: unknown;

        grandTotalsError?: unknown;

        columnSubtotalsError?: unknown;

        rowSubtotalsError?: unknown;

        isRowTotalsLoading?: boolean;

        isRowSubtotalsLoading?: boolean;

        isGrandTotalsLoading?: boolean;

        isSubtotalsLoading?: boolean;
        columnProperties?: Record<string, ColumnProperties>;
        isMinimal: boolean;
        isDashboard?: boolean;
        onColumnWidthChange?: (fieldId: string, width: number) => void;
        parameters?: ParametersValuesMap;
        sortBy?: SortField[];

        renderSortMenu?: (target: PivotSortMenuTarget) => React.ReactNode;
        enableContextMenu?: boolean;
    };

export type PivotSortMenuTarget =
    | {
          kind: 'pivotColumn';
          dataColIndex: number;
          metricReference: string;
          pivotValues: Array<{ reference: string; value: unknown }>;
      }
    | { kind: 'indexDim'; reference: string }
    | { kind: 'groupByDim'; reference: string };

const PivotTable: FC<PivotTableProps> = ({
    data,
    conditionalFormattings,
    minMaxMap = {},
    hideRowNumbers = false,
    getFieldLabel,
    getField,
    className,
    showSubtotals = false,
    showSubtotalsExpanded = false,
    showRowGrouping = false,
    isColumnTotalsLoading = false,
    columnTotalsError,
    rowTotalsError,
    grandTotalsError,
    columnSubtotalsError,
    rowSubtotalsError,
    isRowTotalsLoading = false,
    isRowSubtotalsLoading = false,
    isGrandTotalsLoading = false,
    isSubtotalsLoading = false,
    columnProperties = {},
    isMinimal = false,
    isDashboard = false,
    onColumnWidthChange,
    parameters,
    sortBy,
    renderSortMenu,
    enableContextMenu = true,
    ...tableProps
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const colorScheme = useComputedColorScheme();
    const containerRef = useRef<HTMLDivElement>(null);
    const [grouping, setGrouping] = React.useState<GroupingState>([]);




    const groupingOnlyMode = showRowGrouping && !showSubtotals;
    const expandAllByDefault = showSubtotalsExpanded || groupingOnlyMode;
    const [expanded, setExpanded] = React.useState<ExpandedState>(
        expandAllByDefault ? true : {},
    );







    const [prevExpandAllByDefault, setPrevExpandAllByDefault] =
        React.useState(expandAllByDefault);
    if (expandAllByDefault !== prevExpandAllByDefault) {
        setPrevExpandAllByDefault(expandAllByDefault);
        setExpanded(expandAllByDefault ? true : {});
    }

    const { handleResizeStart, resizeHandleClassName } = useColumnResize({
        onColumnWidthChange,
    });





    const [measuredColumnWidths, setMeasuredColumnWidths] = useState<
        Map<string, number>
    >(() => new Map());
    const cellObserversRef = useRef<Map<string, ResizeObserver>>(new Map());

    useEffect(
        () => () => {
            cellObserversRef.current.forEach((obs) => obs.disconnect());
            cellObserversRef.current.clear();
        },
        [],
    );

    const measureCellRef = useCallback(
        (columnId: string) => (el: HTMLTableCellElement | null) => {
            const existing = cellObserversRef.current.get(columnId);
            if (existing) {
                existing.disconnect();
                cellObserversRef.current.delete(columnId);
            }
            if (!el) return;
            const obs = new ResizeObserver(() => {
                const width = el.getBoundingClientRect().width;
                if (width === 0) return;
                setMeasuredColumnWidths((prev) => {
                    const current = prev.get(columnId);
                    if (
                        current !== undefined &&
                        Math.abs(current - width) < 0.5
                    ) {
                        return prev;
                    }
                    const next = new Map(prev);
                    next.set(columnId, width);
                    return next;
                });
            });
            obs.observe(el);
            cellObserversRef.current.set(columnId, obs);
        },
        [],
    );


    const numLabelCols = useMemo(
        () =>
            data.retrofitData.pivotColumnInfo.filter(
                (col) =>
                    col.columnType === 'label' ||
                    col.columnType === 'indexValue',
            ).length,
        [data],
    );

    const metricLabelHeaderRowIndex = useMemo(
        () => getMetricLabelHeaderRowIndex(data),
        [data],
    );
    const pivotColumnIdentities = useMemo(
        () => getPivotColumnIdentities(data),
        [data],
    );


    const sortMatchByDataColIndex = useMemo(() => {
        const result = new Map<number, SortField>();
        if (!sortBy?.length) return result;

        for (const sort of sortBy) {
            const pivots = sort.pivotValues ?? [];

            if (pivots.length > 0) {


                for (
                    let colIdx = 0;
                    colIdx < pivotColumnIdentities.length;
                    colIdx += 1
                ) {
                    const identity = pivotColumnIdentities[colIdx];
                    const allMatch = pivots.every((pv) => {
                        const found = identity.pivotValues.find(
                            (p) => p.reference === pv.reference,
                        );
                        return (
                            found !== undefined && found.rawValue === pv.value
                        );
                    });
                    if (!allMatch) continue;
                    const colMetric = identity.metricFieldId;
                    const metricMatches =
                        colMetric === undefined || colMetric === sort.fieldId;
                    if (metricMatches && !result.has(colIdx)) {
                        result.set(colIdx, sort);
                        break;
                    }
                }
                continue;
            }



            const item = getField?.(sort.fieldId);
            const isValueColumnSort =
                item && isField(item) && item.fieldType === FieldType.METRIC;
            if (!isValueColumnSort) continue;

            if (metricLabelHeaderRowIndex < 0) {
                if (pivotColumnIdentities.length > 0 && !result.has(0)) {
                    result.set(0, sort);
                }
                continue;
            }

            for (
                let colIdx = 0;
                colIdx < pivotColumnIdentities.length;
                colIdx += 1
            ) {
                if (
                    pivotColumnIdentities[colIdx].metricFieldId ===
                        sort.fieldId &&
                    !result.has(colIdx)
                ) {
                    result.set(colIdx, sort);
                    break;
                }
            }
        }
        return result;
    }, [getField, sortBy, pivotColumnIdentities, metricLabelHeaderRowIndex]);

    const hasColumnTotals = data.pivotConfig.columnTotals;

    const hasRowTotals = data.pivotConfig.rowTotals;

    const hasCustomWidths = useMemo(
        () =>
            Object.values(columnProperties).some(
                (prop) => prop?.width !== undefined,
            ),
        [columnProperties],
    );




    const rowNumberWidth = useMemo(() => {
        if (hideRowNumbers) return 0;
        const rowCount = data.retrofitData.allCombinedData.length;
        return `${rowCount}`.length * 10 + 20;
    }, [hideRowNumbers, data.retrofitData.allCombinedData.length]);






    const isLabelColumnFrozen = useMemo(() => {
        if (!data.pivotConfig.metricsAsRows) return false;
        const labelMetricIds = new Set<string>();
        for (const row of data.indexValues) {
            for (const entry of row) {
                if (entry.type === 'label') labelMetricIds.add(entry.fieldId);
            }
        }
        for (const id of labelMetricIds) {
            if (columnProperties[id]?.frozen === true) return true;
        }
        return false;
    }, [data.indexValues, data.pivotConfig.metricsAsRows, columnProperties]);

    const frozenLayout = useMemo(
        () =>
            getFrozenColumnLayout({
                pivotColumnInfo: data.retrofitData.pivotColumnInfo,
                columnProperties,
                rowNumberWidth,
                defaultColumnWidth: 100,
                measuredWidths: measuredColumnWidths,
                labelColumnFrozen: isLabelColumnFrozen,
            }),
        [
            data.retrofitData.pivotColumnInfo,
            columnProperties,
            rowNumberWidth,
            measuredColumnWidths,
            isLabelColumnFrozen,
        ],
    );

    const { columns, columnOrder, colWidths } = useMemo(() => {

        const allDimensionsPivoted =
            data.indexValueTypes.length === 0 &&
            data.titleFields[0].length === 1;

        const indexPlaceholders: Record<string, ResultValue>[] = Array(
            data.indexValueTypes.length,
        ).fill({});

        const headerPlaceholders: Record<string, ResultValue>[] = Array(
            data.headerValues.length,
        ).fill({});

        const headerInfoForColumns = data.headerValues.reduce<
            Array<Record<string, ResultValue>>
        >((acc, headerRow) => {
            return headerRow.map((headerColValue, headerColIndex) =>
                'value' in headerColValue
                    ? {
                          ...acc[headerColIndex],
                          [headerColValue.fieldId]: headerColValue.value,
                      }
                    : acc[headerColIndex],
            );
        }, headerPlaceholders);

        const finalHeaderInfoForColumns = [
            ...indexPlaceholders,
            ...headerInfoForColumns,
        ];

        const newColumnOrder: string[] = [];
        const newColWidths: (number | undefined)[] = [];
        if (!hideRowNumbers) {
            newColumnOrder.push(ROW_NUMBER_COLUMN_ID);
            newColWidths.push(rowNumberWidth);
        }
        if (allDimensionsPivoted) {
            newColumnOrder.push(allPivotedSpacerColumn.id);
            newColWidths.push(undefined);
        }

        let newColumns = data.retrofitData.pivotColumnInfo.map(
            (col, colIndex) => {
                newColumnOrder.push(col.fieldId);

                const itemId = col.underlyingId || col.baseId || col.fieldId;
                const item = itemId ? getField(itemId) : undefined;


                const widthKey =
                    col.columnType === 'indexValue' ||
                    col.columnType === 'label'
                        ? col.fieldId
                        : col.underlyingId || col.baseId;
                const colWidth = widthKey
                    ? columnProperties[widthKey]?.width
                    : undefined;
                newColWidths.push(colWidth);
                const column: TableColumn = columnHelper.accessor(
                    (row: ResultRow) => {
                        return row[col.fieldId];
                    },
                    {
                        id: col.fieldId,
                        cell: getFormattedValueCell,
                        meta: {
                            item: item,
                            width: colWidth,
                            type: col.columnType,
                            headerInfo:
                                colIndex < finalHeaderInfoForColumns.length
                                    ? finalHeaderInfoForColumns[colIndex]
                                    : undefined,
                            frozenLayout: frozenLayout.get(col.fieldId),
                        },
                        aggregatedCell: (info) => {
                            if (info.row.getIsGrouped()) {
                                const groupingValuesAndSubtotalKey =
                                    getGroupingValuesAndSubtotalKey(info);

                                if (!groupingValuesAndSubtotalKey) {
                                    return null;
                                }

                                const { groupingValues, subtotalGroupKey } =
                                    groupingValuesAndSubtotalKey;

                                const isRowTotal =
                                    col.columnType === 'rowTotal';
                                const subtotalValue = isRowTotal
                                    ? getRowSubtotalValue(
                                          data.groupedRowSubtotals,
                                          subtotalGroupKey,
                                          groupingValues,
                                          col.underlyingId,
                                      )
                                    : getSubtotalValueFromGroup(
                                          findMatchingSubtotal(
                                              data.groupedSubtotals?.[
                                                  subtotalGroupKey
                                              ],
                                              groupingValues,
                                              finalHeaderInfoForColumns[
                                                  colIndex
                                              ],
                                          ),
                                          col.baseId ?? col.fieldId,
                                      );

                                if (subtotalValue === null) {
                                    return null;
                                }

                                const subtotalError = isRowTotal
                                    ? rowSubtotalsError
                                    : columnSubtotalsError;
                                if (
                                    subtotalValue === undefined &&
                                    subtotalError &&
                                    (isRowTotal || canHaveWarehouseTotal(item))
                                ) {
                                    return (
                                        <TotalCalculationErrorCell
                                            error={subtotalError}
                                        />
                                    );
                                }

                                if (
                                    subtotalValue === undefined &&
                                    (isRowTotal
                                        ? isRowSubtotalsLoading
                                        : isSubtotalsLoading) &&
                                    canHaveWarehouseTotal(item)
                                ) {
                                    return (
                                        <Skeleton
                                            height={16}
                                            width="min(60%, 50px)"
                                            ml="auto"
                                        />
                                    );
                                }

                                return (
                                    <Text span inherit fw={600}>
                                        {formatItemValue(
                                            item,
                                            subtotalValue,
                                            false,
                                            parameters,
                                        )}
                                    </Text>
                                );
                            }
                        },
                    },
                );
                return column;
            },
        );

        if (allDimensionsPivoted)
            newColumns = [allPivotedSpacerColumn, ...newColumns];
        if (!hideRowNumbers) newColumns = [rowColumn, ...newColumns];

        return {
            columns: newColumns,
            columnOrder: newColumnOrder,
            colWidths: newColWidths,
        };
    }, [
        data,
        hideRowNumbers,
        getField,
        columnProperties,
        frozenLayout,
        rowNumberWidth,
        parameters,
        isSubtotalsLoading,
        isRowSubtotalsLoading,
        columnSubtotalsError,
        rowSubtotalsError,
    ]);


    const minTableWidth = useMemo(() => {
        if (!hasCustomWidths) return undefined;
        return colWidths.reduce<number>(
            (sum, w) => sum + (w ?? MIN_AUTO_COL_WIDTH),
            0,
        );
    }, [hasCustomWidths, colWidths]);




    const columnVisibility = useMemo(() => {
        const visibility: Record<string, boolean> = {};
        for (const col of data.retrofitData.pivotColumnInfo) {
            if (col.columnType === 'passthrough') {
                visibility[col.fieldId] = false;
            }
        }
        return visibility;
    }, [data.retrofitData.pivotColumnInfo]);

    const table = useReactTable({
        data: data.retrofitData.allCombinedData,
        columns: columns,
        state: {
            grouping,
            expanded,
            columnOrder: columnOrder,
            columnVisibility,
            columnPinning: {
                left: [ROW_NUMBER_COLUMN_ID],
            },
        },
        onGroupingChange: setGrouping,
        onExpandedChange: setExpanded,






        autoResetExpanded: false,
        getExpandedRowModel: getExpandedRowModel(),
        getGroupedRowModel: getGroupedRowModelLightdash(),
        getCoreRowModel: getCoreRowModel(),
        meta: {
            columnProperties,
            minMaxMap,
        },
    });

    const { rows: tableRows } = table.getRowModel();
    const metricsAsRowsMetricIds = useMemo(
        () => getMetricsAsRowsMetricIds(data.indexValues),
        [data.indexValues],
    );
    const projectedRows = useMemo(
        () =>
            projectMetricsAsRowsSubtotalRenderRows({
                rows: tableRows,
                metricFieldIds: metricsAsRowsMetricIds,
                enabled: data.pivotConfig.metricsAsRows && showSubtotals,
            }),
        [
            tableRows,
            metricsAsRowsMetricIds,
            data.pivotConfig.metricsAsRows,
            showSubtotals,
        ],
    );

    const { rowHeight } = useTableDisplay(); // SHUZI-PATCH
    const rowVirtualizer = useVirtualizer({
        getScrollElement: () => containerRef.current,
        count: projectedRows.length,
        estimateSize: () => rowHeight, // SHUZI-PATCH
        overscan: 25,
    });
    useEffect(() => { rowVirtualizer.measure(); }, [rowHeight, rowVirtualizer]); // SHUZI-PATCH
    const virtualRows = rowVirtualizer.getVirtualItems();



    const rowSpanMergesByColumnId = useMemo(() => {
        if (!groupingOnlyMode) return null;
        const groupedColumnIds = getGroupedDimColumnIds(
            data.indexValueTypes,
            columnOrder,
        );
        if (groupedColumnIds.length === 0) return null;
        return getRowSpanMerges(
            tableRows.length,
            groupedColumnIds,
            (rowIndex, columnId) => {
                const cell = tableRows[rowIndex]?.getValue(columnId) as
                    | { value?: ResultValue }
                    | undefined;
                return cell?.value?.raw;
            },
        );
    }, [groupingOnlyMode, data.indexValueTypes, columnOrder, tableRows]);




    const renderedBodyRows = groupingOnlyMode
        ? projectedRows.map((renderRow, renderIndex) => ({
              renderRow,
              renderIndex,
          }))
        : virtualRows.map((virtualRow) => ({
              renderRow: projectedRows[virtualRow.index],
              renderIndex: virtualRow.index,
          }));

    const getColumnTotalValueFromAxis = useCallback(
        (total: unknown, colIndex: number): ResultValue | null => {
            const value = last(data.headerValues)?.[colIndex];
            if (!value || !value.fieldId) throw new Error('Invalid pivot data');

            const item = getField(value.fieldId);


            if (total === null || total === undefined) {
                return null;
            }
            const formattedValue = formatItemValue(
                item,
                total,
                false,
                parameters,
            );

            return {
                raw: total,
                formatted: formattedValue,
            };
        },
        [data.headerValues, getField, parameters],
    );

    const getMetricAsRowColumnTotalValueFromAxis = useCallback(
        (total: unknown, rowIndex: number): ResultValue | null => {
            const value = last(data.columnTotalFields?.[rowIndex]);
            if (!value || !value.fieldId) throw new Error('Invalid pivot data');

            const item = getField(value.fieldId);
            if (total === null || total === undefined) {
                return null;
            }

            const formattedValue = formatItemValue(
                item,
                total,
                false,
                parameters,
            );

            return {
                raw: total,
                formatted: formattedValue,
            };
        },
        [data.columnTotalFields, getField, parameters],
    );

    const getGrandTotalValueFromAxis = useCallback(
        (total: unknown, metricIndex: number): ResultValue | null => {
            const totalField = data.pivotConfig.metricsAsRows
                ? last(data.columnTotalFields?.[metricIndex])
                : last(data.rowTotalFields)?.[metricIndex];
            if (!totalField?.fieldId) return null;
            if (total === null || total === undefined) return null;

            return {
                raw: total,
                formatted: formatItemValue(
                    getField(totalField.fieldId),
                    total,
                    false,
                    parameters,
                ),
            };
        },
        [
            data.columnTotalFields,
            data.pivotConfig.metricsAsRows,
            data.rowTotalFields,
            getField,
            parameters,
        ],
    );

    const getUnderlyingFieldValues = useCallback(
        (row: Row<ResultRow>, dataRowIndex: number, colIndex: number) => {
            const visibleCells = row.getVisibleCells();
            const clickedItem =
                visibleCells[colIndex].column.columnDef.meta?.item;
            const clickedValue = (
                visibleCells[colIndex].getValue() as
                    | ResultRow[string]
                    | undefined
            )?.value;
            return collectPivotUnderlyingValues({
                cells: visibleCells.map((cell) => ({
                    type: cell.column.columnDef.meta?.type,
                    id: cell.column.columnDef.id,
                    value: cell.getValue() as ResultRow[string] | undefined,
                    headerInfo: cell.column.columnDef.meta?.headerInfo,
                })),
                clickedColIndex: colIndex,
                clickedItemId: isField(clickedItem)
                    ? getItemId(clickedItem)
                    : undefined,
                clickedValue,
                labelFieldId: data.indexValues[dataRowIndex].find(
                    (indexValue) => indexValue.type === 'label',
                )?.fieldId,


                hiddenIndexCells: data.hiddenIndexValues?.[dataRowIndex] ?? [],
            });
        },
        [data.indexValues, data.hiddenIndexValues],
    );

    const getBodyCellTemplatedUrlRowContext = useCallback(
        (
            row: Row<ResultRow>,
            dataRowIndex: number | null,
            colIndex: number,
        ) => {


            const cells = row.getAllCells();
            const clickedColumnId = row.getVisibleCells()[colIndex]?.column.id;
            const values = collectPivotBodyRowValues({
                cells: cells.map((cell) => {
                    const cellItem = cell.column.columnDef.meta?.item;
                    return {
                        type: cell.column.columnDef.meta?.type,
                        itemId: cellItem ? getItemId(cellItem) : undefined,
                        value: cell.getValue() as ResultRow[string] | undefined,
                        headerInfo: cell.column.columnDef.meta?.headerInfo,
                    };
                }),
                clickedColIndex: cells.findIndex(
                    (cell) => cell.column.id === clickedColumnId,
                ),
                labelFieldId:
                    dataRowIndex === null
                        ? undefined
                        : data.indexValues[dataRowIndex]?.find(
                              (indexValue) => indexValue.type === 'label',
                          )?.fieldId,
                hiddenIndexCells:
                    dataRowIndex === null
                        ? []
                        : (data.hiddenIndexValues?.[dataRowIndex] ?? []),
                metricsAsRows: data.pivotConfig.metricsAsRows,
            });
            return buildTemplatedUrlRowContext(values, getField);
        },
        [
            data.indexValues,
            data.hiddenIndexValues,
            data.pivotConfig.metricsAsRows,
            getField,
        ],
    );

    const getHeaderCellTemplatedUrlRowContext = useCallback(
        (headerRowIndex: number, headerColIndex: number) =>
            buildTemplatedUrlRowContext(
                collectPivotHeaderRowValues(
                    data.headerValues,
                    headerRowIndex,
                    headerColIndex,
                ),
                getField,
            ),
        [data.headerValues, getField],
    );



    const findDataColumnIndex = useCallback(
        (
            headerInfo: Record<string, ResultValue> | undefined,
        ): number | undefined => {
            if (!headerInfo || data.headerValues.length === 0) return undefined;

            const numColumns = data.headerValues[0]?.length ?? 0;


            for (let colIdx = 0; colIdx < numColumns; colIdx++) {
                const allMatch = data.headerValues.every((headerRow) => {
                    const headerCell = headerRow[colIdx];
                    if (headerCell?.type !== 'value') return true;
                    const expectedValue = headerInfo[headerCell.fieldId]?.raw;
                    return headerCell.value?.raw === expectedValue;
                });
                if (allMatch) return colIdx;
            }
            return undefined;
        },
        [data.headerValues],
    );



    const buildRowFieldsFromHeaderInfo = useCallback(
        (
            headerInfo: Record<string, ResultValue> | undefined,
        ): ConditionalFormattingRowFields => {
            if (!headerInfo) return {};

            return Object.entries(
                headerInfo,
            ).reduce<ConditionalFormattingRowFields>(
                (acc, [fieldId, resultValue]) => {
                    const field = getField(fieldId);
                    if (field && isDimension(field)) {
                        acc[fieldId] = {
                            field,
                            value: resultValue?.raw,
                        };
                    }
                    return acc;
                },
                {},
            );
        },
        [getField],
    );



    const mergeHiddenContextValues = useCallback(
        (
            dimValues: Record<string, unknown>,
        ): ConditionalFormattingRowFields => {
            if (!data.hiddenContextValues) return {};
            const key = getPivotRowContextKey(dimValues);
            const hidden = data.hiddenContextValues[key];
            if (!hidden) return {};
            return Object.entries(
                hidden,
            ).reduce<ConditionalFormattingRowFields>(
                (acc, [fieldId, resultValue]) => {
                    const field = getField(fieldId);
                    if (field)
                        acc[fieldId] = { field, value: resultValue?.raw };
                    return acc;
                },
                {},
            );
        },
        [data.hiddenContextValues, getField],
    );



    const buildRowFieldsForMetricsAsRows = useCallback(
        (
            dataRowIndex: number,
            headerInfo: Record<string, ResultValue> | undefined,
        ): ConditionalFormattingRowFields => {
            const dataColIndex = findDataColumnIndex(headerInfo);
            if (dataColIndex === undefined) return {};


            const pivotedDimensionFields =
                buildRowFieldsFromHeaderInfo(headerInfo);

            const currentIndexDims = extractIndexDimensions(
                data.indexValues[dataRowIndex] ?? [],
            );


            const rowDimensionFields =
                currentIndexDims.reduce<ConditionalFormattingRowFields>(
                    (acc, dim) => {
                        const field = getField(dim.fieldId);
                        if (field && isDimension(field)) {
                            acc[dim.fieldId] = { field, value: dim.value };
                        }
                        return acc;
                    },
                    {},
                );

            const metricFields =
                data.indexValues.reduce<ConditionalFormattingRowFields>(
                    (acc, indexValueRow, metricRowIdx) => {
                        const rowIndexDims =
                            extractIndexDimensions(indexValueRow);


                        const sameIndexGroup =
                            currentIndexDims.length === rowIndexDims.length &&
                            currentIndexDims.every(
                                (dim, i) =>
                                    rowIndexDims[i]?.fieldId === dim.fieldId &&
                                    rowIndexDims[i]?.value === dim.value,
                            );
                        if (!sameIndexGroup) return acc;

                        const labelEntry = indexValueRow.find(
                            (v) => v.type === 'label',
                        );
                        if (!labelEntry) return acc;

                        const metricId = labelEntry.fieldId;
                        const field = getField(metricId);
                        const metricValue =
                            data.dataValues[metricRowIdx]?.[dataColIndex];

                        if (field && !isDimension(field)) {
                            acc[metricId] = { field, value: metricValue?.raw };
                        }
                        return acc;
                    },
                    {},
                );



            const dimValuesForKey: Record<string, unknown> = {};
            Object.entries(rowDimensionFields).forEach(
                ([fieldId, { value }]) => {
                    dimValuesForKey[fieldId] = value;
                },
            );
            if (headerInfo) {
                Object.entries(headerInfo).forEach(([fieldId, rv]) => {
                    dimValuesForKey[fieldId] = rv?.raw;
                });
            }


            return {
                ...pivotedDimensionFields,
                ...rowDimensionFields,
                ...metricFields,
                ...mergeHiddenContextValues(dimValuesForKey),
            };
        },
        [
            data.indexValues,
            data.dataValues,
            findDataColumnIndex,
            getField,
            buildRowFieldsFromHeaderInfo,
            mergeHiddenContextValues,
        ],
    );


    const buildRowFieldsFromVisibleCells = useCallback(
        (
            row: Row<ResultRow>,
            headerInfo: Record<string, ResultValue> | undefined,
        ): ConditionalFormattingRowFields => {

            const pivotedDimensionFields =
                buildRowFieldsFromHeaderInfo(headerInfo);

            const cellFields = row
                .getVisibleCells()
                .reduce<ConditionalFormattingRowFields>((acc, c) => {
                    const cellMeta = c.column.columnDef.meta;
                    if (!cellMeta?.item) return acc;



                    const isIndexDimension = cellMeta.type === 'indexValue';
                    const matchesHeaderContext = isEqual(
                        cellMeta.headerInfo,
                        headerInfo,
                    );

                    if (isIndexDimension || matchesHeaderContext) {
                        const cellValue = c.getValue() as
                            | ResultRow[0]
                            | undefined;
                        acc[getItemId(cellMeta.item)] = {
                            field: cellMeta.item,
                            value: cellValue?.value?.raw,
                        };
                    }
                    return acc;
                }, {});



            const dimValuesForKey: Record<string, unknown> = {};
            Object.values(cellFields).forEach(({ field, value }) => {
                if (isDimension(field))
                    dimValuesForKey[getItemId(field)] = value;
            });
            if (headerInfo) {
                Object.entries(headerInfo).forEach(([fieldId, rv]) => {
                    dimValuesForKey[fieldId] = rv?.raw;
                });
            }


            return {
                ...pivotedDimensionFields,
                ...cellFields,
                ...mergeHiddenContextValues(dimValuesForKey),
            };
        },
        [buildRowFieldsFromHeaderInfo, mergeHiddenContextValues],
    );
    const getEffectiveColorFromRange = useCallback(
        (
            val: number,
            colorRange: ConditionalFormattingColorRange,
            minMaxRange: ConditionalFormattingMinMax,
        ) => {
            const effectiveColorRange =
                colorScheme === 'dark'
                    ? transformColorsForDarkMode(colorRange)
                    : colorRange;
            return getColorFromRange(val, effectiveColorRange, minMaxRange);
        },
        [colorScheme],
    );

    const paddingTop = useMemo(() => {
        return virtualRows.length > 0 ? virtualRows?.[0]?.start || 0 : 0;
    }, [virtualRows]);

    const paddingBottom = useMemo(() => {
        return virtualRows.length > 0
            ? rowVirtualizer.getTotalSize() -
                  (virtualRows?.[virtualRows.length - 1]?.end || 0)
            : 0;
    }, [virtualRows, rowVirtualizer]);

    const cellsCountWithRowNumber = useMemo(() => {
        return (hideRowNumbers ? 0 : 1) + data.cellsCount;
    }, [hideRowNumbers, data.cellsCount]);

    useEffect(() => {




        const groupingActive =
            showSubtotals || (showRowGrouping && !groupingOnlyMode);
        if (groupingActive) {
            const sortedColumns = getGroupedDimColumnIds(
                data.indexValueTypes,
                table.getState().columnOrder,
            );

            if (!isEqual(sortedColumns, table.getState().grouping)) {
                table.setGrouping(sortedColumns);
            }
        } else if (table.getState().grouping.length > 0) {
            table.resetGrouping();
        }
    }, [
        showSubtotals,
        showRowGrouping,
        groupingOnlyMode,
        data.indexValueTypes,
        table,
        columnOrder,
    ]);

    return (
        <Table
            miw={minTableWidth ? `max(100%, ${minTableWidth}px)` : '100%'}
            w={hasCustomWidths ? '100%' : undefined}
            className={
                hasCustomWidths
                    ? `${pivotStyles.fixedLayout}${className ? ` ${className}` : ''}`
                    : className
            }
            {...tableProps}
            containerRef={containerRef}
            isDashboard={isDashboard}
        >
            {hasCustomWidths && (
                <colgroup>
                    {colWidths.map((cw, i) => (
                        <col
                            key={i}
                            style={
                                cw !== undefined
                                    ? { width: `${cw}px` }
                                    : undefined
                            }
                        />
                    ))}
                </colgroup>
            )}
            <Table.Head withSticky>
                {data.headerValues.map((headerValues, headerRowIndex) => (
                    <Table.Row
                        key={`header-row-${headerRowIndex}`}
                        index={headerRowIndex}
                    >

                        {hideRowNumbers
                            ? null
                            : (() => {
                                  const rowNumberSticky =
                                      frozenLayout.size > 0
                                          ? {
                                                className: `${pivotStyles.stickyColumn} ${pivotStyles.stickyHeaderColumn}`,
                                                style: { left: 0 },
                                            }
                                          : ({} as {
                                                className?: string;
                                                style?: React.CSSProperties;
                                            });
                                  return headerRowIndex <
                                      data.headerValues.length - 1 ? (
                                      <Table.Cell
                                          className={rowNumberSticky.className}
                                          style={rowNumberSticky.style}
                                          isMinimal={isMinimal}
                                          w={rowNumberWidth}
                                          miw={rowNumberWidth}
                                          maw={rowNumberWidth}
                                      />
                                  ) : (
                                      <Table.CellHead
                                          className={rowNumberSticky.className}
                                          style={rowNumberSticky.style}
                                          isMinimal={isMinimal}
                                          w={rowNumberWidth}
                                          miw={rowNumberWidth}
                                          maw={rowNumberWidth}
                                          withBoldFont
                                      >
                                          #
                                      </Table.CellHead>
                                  );
                              })()}

                        {data.titleFields[headerRowIndex].map(
                            (titleField, titleFieldIndex) => {
                                const field = titleField?.fieldId
                                    ? getField(titleField?.fieldId)
                                    : undefined;

                                const isEmpty = !titleField?.fieldId;

                                const isHeaderTitle =
                                    titleField?.direction === 'header';

                                const isIndexTitle =
                                    titleField?.direction === 'index';

                                const isGroupByTitle =
                                    titleField?.direction === 'header';

                                const isLastHeaderRow =
                                    headerRowIndex ===
                                    data.headerValues.length - 1;

                                const titleMenuTarget:
                                    | PivotSortMenuTarget
                                    | undefined =
                                    isIndexTitle && titleField?.fieldId
                                        ? {
                                              kind: 'indexDim',
                                              reference: titleField.fieldId,
                                          }
                                        : isGroupByTitle && titleField?.fieldId
                                          ? {
                                                kind: 'groupByDim',
                                                reference: titleField.fieldId,
                                            }
                                          : undefined;
                                const titleIsClickable =
                                    !!titleMenuTarget && !!renderSortMenu;
                                const titleSortMatch =
                                    (isIndexTitle || isGroupByTitle) &&
                                    titleField?.fieldId
                                        ? sortBy?.find(
                                              (s) =>
                                                  s.fieldId ===
                                                      titleField.fieldId &&
                                                  !s.pivotValues?.length,
                                          )
                                        : undefined;
                                const titleSortField = titleSortMatch
                                    ? getField(titleSortMatch.fieldId)
                                    : undefined;
                                const titleSortIcon =
                                    titleSortMatch && titleSortField
                                        ? getSortIcon(
                                              titleSortField,
                                              titleSortMatch.descending,
                                          )
                                        : undefined;

                                const titleInnerContent =
                                    titleField?.fieldId ? (
                                        titleSortIcon ? (
                                            <Group
                                                display="inline-flex"
                                                gap={4}
                                                wrap="nowrap"
                                                align="center"
                                            >
                                                {getFieldLabel(
                                                    titleField.fieldId,
                                                )}
                                                <MantineIcon
                                                    icon={titleSortIcon}
                                                    size={14}
                                                />
                                            </Group>
                                        ) : (
                                            getFieldLabel(titleField.fieldId)
                                        )
                                    ) : undefined;

                                const titleWidthKey = titleField?.fieldId;
                                const titleWidth = titleWidthKey
                                    ? columnProperties[titleWidthKey]?.width
                                    : undefined;
                                const canResizeTitle =
                                    isLastHeaderRow &&
                                    onColumnWidthChange &&
                                    !isMinimal &&
                                    titleWidthKey;

                                const titlePivotCol =
                                    data.retrofitData.pivotColumnInfo[
                                        titleFieldIndex
                                    ];
                                const titleStickyProps = titlePivotCol
                                    ? getStickyHeaderProps(
                                          frozenLayout.get(
                                              titlePivotCol.fieldId,
                                          ),
                                      )
                                    : {};

                                return isEmpty ? (
                                    <Table.Cell
                                        key={`title-${headerRowIndex}-${titleFieldIndex}`}
                                        className={titleStickyProps.className}
                                        style={titleStickyProps.style}
                                        isMinimal={isMinimal}
                                        withMinimalWidth={
                                            !hasCustomWidths && !titleWidth
                                        }
                                    />
                                ) : (
                                    <Table.CellHead
                                        key={`title-${headerRowIndex}-${titleFieldIndex}`}
                                        className={
                                            [
                                                titleStickyProps.className,
                                                titleIsClickable
                                                    ? pivotStyles.clickableHeader
                                                    : undefined,
                                            ]
                                                .filter(Boolean)
                                                .join(' ') || undefined
                                        }
                                        style={titleStickyProps.style}
                                        withAlignRight={isHeaderTitle}
                                        isMinimal={isMinimal}
                                        withMinimalWidth={
                                            !hasCustomWidths &&
                                            (!isLastHeaderRow || !titleWidth)
                                        }
                                        withBoldFont
                                        withTooltip={
                                            isField(field)
                                                ? field.description
                                                : undefined
                                        }
                                        w={
                                            isLastHeaderRow
                                                ? titleWidth
                                                : undefined
                                        }
                                        miw={
                                            isLastHeaderRow
                                                ? titleWidth
                                                : undefined
                                        }
                                        maw={
                                            isLastHeaderRow
                                                ? titleWidth
                                                : undefined
                                        }
                                    >
                                        {titleIsClickable &&
                                        titleField &&
                                        titleMenuTarget &&
                                        renderSortMenu ? (
                                            <Menu position="bottom-start">
                                                <Menu.Target>
                                                    <Box
                                                        component="span"
                                                        role="button"
                                                        tabIndex={0}
                                                    >
                                                        {titleInnerContent}
                                                    </Box>
                                                </Menu.Target>
                                                <Menu.Dropdown>
                                                    {renderSortMenu(
                                                        titleMenuTarget,
                                                    )}
                                                </Menu.Dropdown>
                                            </Menu>
                                        ) : (
                                            titleInnerContent
                                        )}
                                        {canResizeTitle && (
                                            <div
                                                className={
                                                    resizeHandleClassName
                                                }
                                                role="separator"
                                                aria-orientation="vertical"
                                                onMouseDown={(e) =>
                                                    handleResizeStart(
                                                        e,
                                                        titleWidthKey,
                                                    )
                                                }
                                            />
                                        )}
                                    </Table.CellHead>
                                );
                            },
                        )}

                        {headerValues.map((headerValue, headerColIndex) => {
                            const isLabel = headerValue.type === 'label';
                            const field = getField(headerValue.fieldId);

                            const description =
                                isLabel && isField(field)
                                    ? field.description
                                    : undefined;

                            const isLastHeaderRow =
                                headerRowIndex === data.headerValues.length - 1;


                            const colInfo =
                                data.retrofitData.pivotColumnInfo[
                                    numLabelCols + headerColIndex
                                ];
                            const widthKey =
                                colInfo?.underlyingId || colInfo?.baseId;
                            const colWidth = widthKey
                                ? columnProperties[widthKey]?.width
                                : undefined;

                            const canResize =
                                isLastHeaderRow &&
                                onColumnWidthChange &&
                                !isMinimal &&
                                widthKey;



                            const effectiveWidth =
                                isLastHeaderRow ||
                                (!isLabel && headerValue.colSpan === 1)
                                    ? colWidth
                                    : undefined;

                            const headerValueStickyProps = colInfo
                                ? getStickyHeaderProps(
                                      frozenLayout.get(colInfo.fieldId),
                                  )
                                : {};

                            const isMetricLabelRow =
                                metricLabelHeaderRowIndex >= 0 &&
                                headerRowIndex === metricLabelHeaderRowIndex;
                            const columnIdentity =
                                pivotColumnIdentities[headerColIndex];
                            const columnMetricRef =
                                columnIdentity?.metricFieldId;
                            const isClickableHeader =
                                isMetricLabelRow &&
                                isLabel &&
                                !!renderSortMenu &&
                                !!columnMetricRef;
                            const sortMatch =
                                isMetricLabelRow && isLabel
                                    ? sortMatchByDataColIndex.get(
                                          headerColIndex,
                                      )
                                    : undefined;
                            const sortMatchItem = sortMatch
                                ? getField(sortMatch.fieldId)
                                : undefined;
                            const sortIcon =
                                sortMatch && sortMatchItem
                                    ? getSortIcon(
                                          sortMatchItem,
                                          sortMatch.descending,
                                      )
                                    : undefined;

                            const cellClassName = [
                                headerValueStickyProps.className,
                                isClickableHeader
                                    ? pivotStyles.clickableHeader
                                    : undefined,
                            ]
                                .filter(Boolean)
                                .join(' ');

                            const headerInnerContent = sortIcon ? (
                                <Group
                                    display="inline-flex"
                                    gap={4}
                                    wrap="nowrap"
                                    align="center"
                                >
                                    {isLabel
                                        ? getFieldLabel(headerValue.fieldId)
                                        : formatCellContent(headerValue)}
                                    <MantineIcon icon={sortIcon} size={14} />
                                </Group>
                            ) : isLabel ? (
                                getFieldLabel(headerValue.fieldId)
                            ) : (
                                formatCellContent(headerValue)
                            );

                            const pivotMenuTarget: PivotSortMenuTarget | null =
                                columnMetricRef && columnIdentity
                                    ? {
                                          kind: 'pivotColumn',
                                          dataColIndex: headerColIndex,
                                          metricReference: columnMetricRef,
                                          pivotValues:
                                              columnIdentity.pivotValues.map(
                                                  (p) => ({
                                                      reference: p.reference,
                                                      value: p.rawValue,
                                                  }),
                                              ),
                                      }
                                    : null;




                            const headerValueMenuProps =
                                headerValue.type === 'value'
                                    ? getPivotCellInteractionProps({
                                          enabled: enableContextMenu,
                                          withInteractions:
                                              !!headerValue.value.formatted,
                                          withMenu: (
                                              {
                                                  isOpen,
                                                  onClose,
                                                  onCopy,
                                              }: MenuCallbackProps,
                                              render: RenderCallback,
                                          ) => (
                                              <ValueCellMenu
                                                  opened={isOpen}
                                                  item={field}
                                                  value={headerValue.value}
                                                  urlActions={{
                                                      field: isField(field)
                                                          ? field
                                                          : undefined,
                                                      getItem: getField,
                                                      getRowContext: () =>
                                                          getHeaderCellTemplatedUrlRowContext(
                                                              headerRowIndex,
                                                              headerColIndex,
                                                          ),
                                                  }}
                                                  onClose={onClose}
                                                  onCopy={onCopy}
                                                  isMinimal={isMinimal}
                                              >
                                                  {render()}
                                              </ValueCellMenu>
                                          ),
                                      })
                                    : {};

                            return isLabel || headerValue.colSpan > 0 ? (
                                <Table.CellHead
                                    key={`header-${headerRowIndex}-${headerColIndex}`}
                                    className={cellClassName || undefined}
                                    style={headerValueStickyProps.style}
                                    isMinimal={isMinimal}
                                    withBoldFont={isLabel}
                                    withTooltip={description}
                                    withValue={
                                        headerValue.type === 'value'
                                            ? headerValue.value.formatted
                                            : undefined
                                    }
                                    withUrls={
                                        enableContextMenu &&
                                        headerValue.type === 'value' &&
                                        isField(field) &&
                                        !!field.urls?.length
                                    }
                                    {...headerValueMenuProps}
                                    colSpan={
                                        isLabel
                                            ? undefined
                                            : headerValue.colSpan
                                    }
                                    w={effectiveWidth}
                                    miw={effectiveWidth}
                                    maw={effectiveWidth}
                                >
                                    {isClickableHeader && pivotMenuTarget ? (
                                        <Menu position="bottom-start">
                                            <Menu.Target>
                                                <Box
                                                    component="span"
                                                    role="button"
                                                    tabIndex={0}
                                                >
                                                    {headerInnerContent}
                                                </Box>
                                            </Menu.Target>
                                            <Menu.Dropdown>
                                                {renderSortMenu?.(
                                                    pivotMenuTarget,
                                                )}
                                            </Menu.Dropdown>
                                        </Menu>
                                    ) : (
                                        headerInnerContent
                                    )}
                                    {canResize && (
                                        <div
                                            className={resizeHandleClassName}
                                            role="separator"
                                            aria-orientation="vertical"
                                            onMouseDown={(e) =>
                                                handleResizeStart(e, widthKey)
                                            }
                                        />
                                    )}
                                </Table.CellHead>
                            ) : null;
                        })}

                        {hasRowTotals
                            ? data.rowTotalFields?.[headerRowIndex].map(
                                  (totalLabel, headerColIndex) =>
                                      totalLabel ? (
                                          <Table.CellHead
                                              key={`header-total-${headerRowIndex}-${headerColIndex}`}
                                              isMinimal={isMinimal}
                                              withBoldFont
                                              withMinimalWidth={
                                                  !hasCustomWidths
                                              }
                                          >
                                              {totalLabel.fieldId
                                                  ? `Total ${getFieldLabel(totalLabel.fieldId)}`
                                                  : shuziBiTranslate("lightdash:ui_total_03eece5a")}
                                          </Table.CellHead>
                                      ) : (
                                          <Table.Cell
                                              key={`header-total-${headerRowIndex}-${headerColIndex}`}
                                              isMinimal={isMinimal}
                                              withMinimalWidth={
                                                  !hasCustomWidths
                                              }
                                          />
                                      ),
                              )
                            : null}
                    </Table.Row>
                ))}
            </Table.Head>

            <Table.Body>
                {!groupingOnlyMode && paddingTop > 0 && (
                    <VirtualizedArea
                        cellCount={cellsCountWithRowNumber}
                        height={paddingTop}
                    />
                )}

                {renderedBodyRows.map(({ renderRow, renderIndex }) => {
                    if (!renderRow) return null;

                    const { row } = renderRow;
                    const isMetricSubtotal =
                        renderRow.kind === 'metricSubtotal';
                    const dataRowIndex =
                        renderRow.kind === 'standard'
                            ? renderRow.dataRowIndex
                            : null;

                    const toggleExpander = row.getToggleExpandedHandler();




                    const representativeHeaderInfo = row
                        .getVisibleCells()
                        .find((c) => {
                            const m = c.column.columnDef.meta;
                            return (
                                c.column.id !== ROW_NUMBER_COLUMN_ID &&
                                m?.type !== 'indexValue' &&
                                m?.type !== 'label' &&
                                m?.type !== 'rowTotal'
                            );
                        })?.column.columnDef.meta?.headerInfo;

                    const rowLevelFields = isMetricSubtotal
                        ? {}
                        : representativeHeaderInfo
                          ? data.pivotConfig.metricsAsRows &&
                            dataRowIndex !== null
                              ? buildRowFieldsForMetricsAsRows(
                                    dataRowIndex,
                                    representativeHeaderInfo,
                                )
                              : buildRowFieldsFromVisibleCells(
                                    row,
                                    representativeHeaderInfo,
                                )
                          : buildRowFieldsFromVisibleCells(row, undefined);

                    const rowBackgroundColor = getRowConditionalFormattingColor(
                        {
                            conditionalFormattings,
                            rowFields: rowLevelFields,
                            minMaxMap,
                        },
                    );

                    const rowConditionalFormattingConfig =
                        getRowConditionalFormattingConfig({
                            conditionalFormattings,
                            rowFields: rowLevelFields,
                            minMaxMap,
                        });

                    return (
                        <Table.Row
                            key={
                                isMetricSubtotal
                                    ? `subtotal-${row.id}-${renderRow.metricFieldId}`
                                    : `row-${row.id}`
                            }
                            index={renderIndex}
                            data-index={renderIndex} // SHUZI-PATCH
                            ref={rowVirtualizer.measureElement} // SHUZI-PATCH
                        >
                            {row.getVisibleCells().map((cell, colIndex) => {



                                const measureRef =
                                    renderIndex === 0
                                        ? measureCellRef(cell.column.id)
                                        : undefined;
                                if (cell.column.id === ROW_NUMBER_COLUMN_ID) {
                                    const rowNumberStickyBody =
                                        frozenLayout.size > 0
                                            ? {
                                                  className:
                                                      pivotStyles.stickyColumn,
                                                  style: { left: 0 },
                                              }
                                            : ({} as {
                                                  className?: string;
                                                  style?: React.CSSProperties;
                                              });
                                    return (
                                        <Table.Cell
                                            key={cell.id}
                                            ref={measureRef}
                                            className={
                                                rowNumberStickyBody.className
                                            }
                                            style={rowNumberStickyBody.style}
                                            isMinimal={isMinimal}
                                            w={rowNumberWidth}
                                            miw={rowNumberWidth}
                                            maw={rowNumberWidth}
                                        >









                                            {isMetricSubtotal ||
                                            (groupingOnlyMode &&
                                                row.getIsGrouped())
                                                ? null
                                                : flexRender(
                                                      cell.column.columnDef
                                                          .cell,
                                                      cell.getContext(),
                                                  )}
                                        </Table.Cell>
                                    );
                                }






                                const rowSpanMerge =
                                    rowSpanMergesByColumnId?.get(
                                        cell.column.id,
                                    )?.[renderIndex];
                                if (
                                    rowSpanMerge &&
                                    !rowSpanMerge.isBlockStart
                                ) {
                                    return null;
                                }

                                const meta = cell.column.columnDef.meta;
                                const isRowTotal = meta?.type === 'rowTotal';
                                const isDataColumn =
                                    meta?.type !== 'indexValue' &&
                                    meta?.type !== 'label' &&
                                    !isRowTotal;
                                const metricFieldId = isMetricSubtotal
                                    ? renderRow.metricFieldId
                                    : dataRowIndex !== null
                                      ? data.indexValues[dataRowIndex]?.find(
                                            (indexValue) =>
                                                indexValue.type === 'label',
                                        )?.fieldId
                                      : undefined;
                                let item = meta?.item;

                                if (
                                    data.pivotConfig.metricsAsRows &&
                                    (isDataColumn || isRowTotal) &&
                                    metricFieldId
                                ) {
                                    item = getField(metricFieldId);
                                } else if (
                                    item &&
                                    isDimension(item) &&
                                    dataRowIndex !== null
                                ) {
                                    item = metricFieldId
                                        ? getField(metricFieldId)
                                        : item;
                                }

                                const fullValue =
                                    cell.getValue() as ResultRow[0];
                                const metricSubtotalValue =
                                    isMetricSubtotal &&
                                    (isDataColumn || isRowTotal)
                                        ? (() => {
                                              const groupingMatch =
                                                  getGroupingValuesAndSubtotalKey(
                                                      cell.getContext(),
                                                  );
                                              if (!groupingMatch) return null;

                                              if (isRowTotal) {
                                                  return getRowSubtotalValue(
                                                      data.groupedRowSubtotals,
                                                      groupingMatch.subtotalGroupKey,
                                                      groupingMatch.groupingValues,
                                                      renderRow.metricFieldId,
                                                  );
                                              }

                                              const subtotal =
                                                  findMatchingSubtotal(
                                                      data.groupedSubtotals?.[
                                                          groupingMatch
                                                              .subtotalGroupKey
                                                      ],
                                                      groupingMatch.groupingValues,
                                                      meta?.headerInfo ?? {},
                                                  );
                                              return getSubtotalValueFromGroup(
                                                  subtotal,
                                                  renderRow.metricFieldId,
                                              );
                                          })()
                                        : null;
                                const metricSubtotalResultValue:
                                    | ResultValue
                                    | undefined =
                                    isMetricSubtotal &&
                                    (isDataColumn || isRowTotal) &&
                                    metricSubtotalValue !== null
                                        ? {
                                              raw: metricSubtotalValue,
                                              formatted: formatItemValue(
                                                  item,
                                                  metricSubtotalValue,
                                                  false,
                                                  parameters,
                                              ),
                                          }
                                        : undefined;
                                const metricSubtotalLabelValue:
                                    | ResultValue
                                    | undefined =
                                    isMetricSubtotal && meta?.type === 'label'
                                        ? {
                                              raw: renderRow.metricFieldId,
                                              formatted:
                                                  getFieldLabel(
                                                      renderRow.metricFieldId,
                                                  ) ?? renderRow.metricFieldId,
                                          }
                                        : undefined;
                                const value = isMetricSubtotal
                                    ? isDataColumn || isRowTotal
                                        ? metricSubtotalResultValue
                                        : meta?.type === 'label'
                                          ? metricSubtotalLabelValue
                                          : meta?.type === 'indexValue' &&
                                              cell.getIsGrouped()
                                            ? fullValue?.value
                                            : undefined
                                    : fullValue?.value;







                                const isBlankMergeDataCell =
                                    groupingOnlyMode &&
                                    isDataColumn &&
                                    value?.raw == null;



                                const currentHeaderInfo =
                                    cell.column.columnDef.meta?.headerInfo;

                                const rowFieldsForCell = isMetricSubtotal
                                    ? {}
                                    : data.pivotConfig.metricsAsRows &&
                                        dataRowIndex !== null
                                      ? buildRowFieldsForMetricsAsRows(
                                            dataRowIndex,
                                            currentHeaderInfo,
                                        )
                                      : buildRowFieldsFromVisibleCells(
                                            row,
                                            currentHeaderInfo,
                                        );

                                const cellConditionalFormattingConfig =
                                    isMetricSubtotal
                                        ? undefined
                                        : getConditionalFormattingConfig({
                                              field: item,
                                              value: value?.raw,
                                              minMaxMap,
                                              conditionalFormattings,
                                              rowFields: rowFieldsForCell,
                                              applyTo:
                                                  ConditionalFormattingColorApplyTo.CELL,
                                          });
                                const textConditionalFormattingConfig =
                                    isMetricSubtotal
                                        ? undefined
                                        : getConditionalFormattingConfig({
                                              field: item,
                                              value: value?.raw,
                                              minMaxMap,
                                              conditionalFormattings,
                                              rowFields: rowFieldsForCell,
                                              applyTo:
                                                  ConditionalFormattingColorApplyTo.TEXT,
                                          });

                                const cellConditionalFormattingResult =
                                    getConditionalFormattingColor({
                                        field: item,
                                        value: value?.raw,
                                        config: cellConditionalFormattingConfig,
                                        minMaxMap,
                                        getColorFromRange:
                                            getEffectiveColorFromRange,
                                    });
                                const textConditionalFormattingResult =
                                    getConditionalFormattingColor({
                                        field: item,
                                        value: value?.raw,
                                        config: textConditionalFormattingConfig,
                                        minMaxMap,
                                        getColorFromRange:
                                            getEffectiveColorFromRange,
                                    });

                                const conditionalFormatting = (() => {
                                    const tooltipContent =
                                        [
                                            getConditionalFormattingDescription(
                                                item,
                                                cellConditionalFormattingConfig,
                                                rowFieldsForCell,
                                                getConditionalRuleLabelFromItem,
                                            ),
                                            getConditionalFormattingDescription(
                                                item,
                                                textConditionalFormattingConfig,
                                                rowFieldsForCell,
                                                getConditionalRuleLabelFromItem,
                                            ),
                                        ]
                                            .filter(
                                                (
                                                    description,
                                                    index,
                                                    descriptions,
                                                ) =>
                                                    description &&
                                                    descriptions.indexOf(
                                                        description,
                                                    ) === index,
                                            )
                                            .join('; ') || undefined;


                                    if (
                                        !cellConditionalFormattingResult &&
                                        !textConditionalFormattingResult
                                    ) {
                                        return rowBackgroundColor
                                            ? {
                                                  tooltipContent,
                                                  color: readableColor(
                                                      rowBackgroundColor,
                                                  ),
                                                  backgroundColor:
                                                      rowBackgroundColor,
                                              }
                                            : undefined;
                                    }

                                    const backgroundColor =
                                        cellConditionalFormattingResult &&
                                        isHexCodeColor(
                                            cellConditionalFormattingResult.color,
                                        )
                                            ? cellConditionalFormattingResult.color
                                            : rowBackgroundColor;
                                    let color: string | undefined;
                                    if (
                                        textConditionalFormattingResult &&
                                        isHexCodeColor(
                                            textConditionalFormattingResult.color,
                                        )
                                    ) {
                                        color =
                                            textConditionalFormattingResult.color;
                                    } else if (backgroundColor) {
                                        color = readableColor(backgroundColor);
                                    }

                                    if (!color && !backgroundColor) {
                                        return undefined;
                                    }

                                    return {
                                        tooltipContent,
                                        color,
                                        backgroundColor,
                                    };
                                })();


                                const fontColor = conditionalFormatting?.color;

                                const textStyle =
                                    getConditionalFormattingTextStyle([
                                        cellConditionalFormattingConfig,
                                        textConditionalFormattingConfig,
                                        rowConditionalFormattingConfig,
                                    ]);


                                const labelFieldDescription = (() => {
                                    if (meta?.type !== 'label')
                                        return undefined;
                                    if (!metricFieldId) return undefined;
                                    const labelField = getField(metricFieldId);
                                    return isField(labelField)
                                        ? labelField.description
                                        : undefined;
                                })();




                                const urlField =
                                    meta?.type === 'indexValue'
                                        ? meta.item
                                        : item;
                                const urlActions =
                                    isRowTotal || meta?.type === 'label'
                                        ? undefined
                                        : {
                                              field: isField(urlField)
                                                  ? urlField
                                                  : undefined,
                                              getItem: getField,
                                              getRowContext: () =>
                                                  getBodyCellTemplatedUrlRowContext(
                                                      row,
                                                      dataRowIndex,
                                                      colIndex,
                                                  ),
                                          };
                                const hasUrlActions =
                                    !!urlActions?.field?.urls?.length;

                                const suppressContextMenu =
                                    isMetricSubtotal ||
                                    ((value === undefined ||
                                        cell.getIsPlaceholder()) &&
                                        !cell.getIsAggregated() &&
                                        !cell.getIsGrouped());
                                const allowInteractions = !suppressContextMenu
                                    ? !!value?.formatted
                                    : undefined;

                                const cellWidth = meta?.width;

                                const stickyCellProps = getStickyCellProps(
                                    meta?.frozenLayout,
                                );

                                const TableCellComponent = isRowTotal
                                    ? Table.CellHead
                                    : Table.Cell;
                                return (
                                    <TableCellComponent
                                        key={cell.id}
                                        ref={measureRef}
                                        rowSpan={
                                            rowSpanMerge &&
                                            rowSpanMerge.rowSpan > 1
                                                ? rowSpanMerge.rowSpan
                                                : undefined
                                        }
                                        className={



                                            rowSpanMerge &&
                                            rowSpanMerge.rowSpan > 1
                                                ? `${pivotStyles.mergedDimCell}${
                                                      stickyCellProps.className
                                                          ? ` ${stickyCellProps.className}`
                                                          : ''
                                                  }`
                                                : stickyCellProps.className
                                        }
                                        style={stickyCellProps.style}
                                        isMinimal={isMinimal}
                                        withAlignRight={isNumericItem(item)}
                                        w={cellWidth}
                                        miw={cellWidth}
                                        maw={cellWidth}
                                        withColor={conditionalFormatting?.color}
                                        withTextStyle={textStyle ?? false}
                                        withBoldFont={meta?.type === 'label'}
                                        withBackground={
                                            conditionalFormatting?.backgroundColor ??
                                            false
                                        }
                                        withTooltip={
                                            labelFieldDescription ||
                                            conditionalFormatting?.tooltipContent
                                        }
                                        withValue={value?.formatted}
                                        withUrls={
                                            enableContextMenu &&
                                            !!allowInteractions &&
                                            hasUrlActions
                                        }
                                        {...getPivotCellInteractionProps({
                                            enabled: enableContextMenu,
                                            withInteractions: allowInteractions,
                                            withMenu: (
                                                {
                                                    isOpen,
                                                    onClose,
                                                    onCopy,
                                                }: MenuCallbackProps,
                                                render: RenderCallback,
                                            ) => (
                                                <ValueCellMenu
                                                    opened={isOpen}
                                                    rowIndex={
                                                        dataRowIndex ??
                                                        undefined
                                                    }
                                                    colIndex={colIndex}
                                                    item={item}
                                                    urlActions={urlActions}
                                                    value={value}
                                                    getUnderlyingFieldValues={
                                                        isRowTotal ||
                                                        dataRowIndex === null
                                                            ? undefined
                                                            : (
                                                                  _rowIndex,
                                                                  targetColIndex,
                                                              ) =>
                                                                  getUnderlyingFieldValues(
                                                                      row,
                                                                      dataRowIndex,
                                                                      targetColIndex,
                                                                  )
                                                    }
                                                    onClose={onClose}
                                                    onCopy={onCopy}
                                                    isMinimal={isMinimal}
                                                >
                                                    {render()}
                                                </ValueCellMenu>
                                            ),
                                        })}
                                    >
                                        {isMetricSubtotal &&
                                        meta?.type === 'label' ? (
                                            <Text span fw={600}>
                                                {getFieldLabel(
                                                    renderRow.metricFieldId,
                                                ) ?? renderRow.metricFieldId}
                                            </Text>
                                        ) : isMetricSubtotal &&
                                          (isDataColumn || isRowTotal) ? (
                                            metricSubtotalValue === undefined &&
                                            (isRowTotal
                                                ? rowSubtotalsError
                                                : columnSubtotalsError) ? (
                                                <TotalCalculationErrorCell
                                                    error={
                                                        isRowTotal
                                                            ? rowSubtotalsError
                                                            : columnSubtotalsError
                                                    }
                                                />
                                            ) : metricSubtotalValue ===
                                                  undefined &&
                                              (isRowTotal
                                                  ? isRowSubtotalsLoading
                                                  : isSubtotalsLoading) &&
                                              isNumericItem(item) ? (
                                                <Skeleton
                                                    height={16}
                                                    width="min(60%, 50px)"
                                                    ml="auto"
                                                />
                                            ) : metricSubtotalValue ===
                                              null ? null : (
                                                <Text span fw={600}>
                                                    {value?.formatted}
                                                </Text>
                                            )
                                        ) : isMetricSubtotal &&
                                          meta?.type === 'indexValue' &&
                                          !cell.getIsGrouped() ? null : cell.getIsGrouped() ? (







                                            groupingOnlyMode ? (
                                                flexRender(
                                                    cell.column.columnDef.cell,
                                                    cell.getContext(),
                                                )
                                            ) : isMetricSubtotal &&
                                              renderRow.metricIndex >
                                                  0 ? null : (
                                                <Group gap="two" wrap="nowrap">
                                                    <Button
                                                        size="compact-xs"
                                                        variant="subtle"
                                                        styles={(theme) => ({
                                                            root: {
                                                                height: 'unset',
                                                                paddingLeft:
                                                                    theme
                                                                        .spacing
                                                                        .two,
                                                                paddingRight:
                                                                    theme
                                                                        .spacing
                                                                        .xxs,
                                                                fontFeatureSettings:
                                                                    "'tnum'",
                                                            },
                                                            section: {
                                                                marginRight: 0,
                                                            },
                                                        })}
                                                        onClick={(
                                                            e: React.MouseEvent<HTMLButtonElement>,
                                                        ) => {
                                                            e.stopPropagation();
                                                            e.preventDefault();
                                                            toggleExpander();
                                                        }}
                                                        leftSection={
                                                            <MantineIcon
                                                                size={14}
                                                                icon={
                                                                    row.getIsExpanded()
                                                                        ? IconChevronDown
                                                                        : IconChevronRight
                                                                }
                                                            />
                                                        }
                                                        style={{
                                                            color:
                                                                fontColor ??
                                                                'inherit',
                                                        }}
                                                    >
                                                        {`(${
                                                            isMetricSubtotal
                                                                ? renderRow.sourceRowCount
                                                                : countSubRows(
                                                                      row,
                                                                  )
                                                        })`}
                                                    </Button>
                                                    {flexRender(
                                                        cell.column.columnDef
                                                            .cell,
                                                        cell.getContext(),
                                                    )}
                                                </Group>
                                            )
                                        ) : cell.getIsAggregated() ? (







                                            groupingOnlyMode ? null : (
                                                flexRender(
                                                    cell.column.columnDef
                                                        .aggregatedCell ??
                                                        cell.column.columnDef
                                                            .cell,
                                                    cell.getContext(),
                                                )
                                            )
                                        ) : cell.getIsPlaceholder() ||
                                          isBlankMergeDataCell ? null : isRowTotal &&
                                          value?.raw == null &&
                                          rowTotalsError ? (
                                            <TotalCalculationErrorCell
                                                error={rowTotalsError}
                                            />
                                        ) : isRowTotal && isRowTotalsLoading ? (
                                            <Skeleton
                                                height={16}
                                                width="min(60%, 50px)"
                                                ml="auto"
                                            />
                                        ) : (
                                            flexRender(
                                                cell.column.columnDef.cell,
                                                cell.getContext(),
                                            )
                                        )}
                                    </TableCellComponent>
                                );
                            })}
                        </Table.Row>
                    );
                })}

                {!groupingOnlyMode && paddingBottom > 0 && (
                    <VirtualizedArea
                        cellCount={cellsCountWithRowNumber}
                        height={paddingBottom}
                    />
                )}
            </Table.Body>

            {hasColumnTotals ? (
                <Table.Footer withSticky>
                    {data.columnTotals?.map((row, totalRowIndex) => {
                        const totalRowCount = data.columnTotals?.length ?? 1;
                        const stickyIndex = totalRowCount - 1 - totalRowIndex;
                        return (
                            <Table.Row
                                key={`column-total-${totalRowIndex}`}
                                index={stickyIndex}
                            >

                                {hideRowNumbers
                                    ? null
                                    : (() => {
                                          const footerRowNumberSticky =
                                              frozenLayout.size > 0
                                                  ? {
                                                        className:
                                                            pivotStyles.stickyColumn,
                                                        style: { left: 0 },
                                                    }
                                                  : ({} as {
                                                        className?: string;
                                                        style?: React.CSSProperties;
                                                    });
                                          return (
                                              <Table.Cell
                                                  className={
                                                      footerRowNumberSticky.className
                                                  }
                                                  style={
                                                      footerRowNumberSticky.style
                                                  }
                                                  w={rowNumberWidth}
                                                  miw={rowNumberWidth}
                                                  maw={rowNumberWidth}
                                              />
                                          );
                                      })()}


                                {data.columnTotalFields?.[totalRowIndex].map(
                                    (totalLabel, totalColIndex) => {
                                        const footerPivotCol =
                                            data.retrofitData.pivotColumnInfo[
                                                totalColIndex
                                            ];
                                        const footerStickyProps = footerPivotCol
                                            ? getStickyCellProps(
                                                  frozenLayout.get(
                                                      footerPivotCol.fieldId,
                                                  ),
                                              )
                                            : {};
                                        return totalLabel ? (
                                            <Table.CellHead
                                                key={`footer-total-${totalRowIndex}-${totalColIndex}`}
                                                className={
                                                    footerStickyProps.className
                                                }
                                                style={footerStickyProps.style}
                                                isMinimal={isMinimal}
                                                withAlignRight
                                                withBoldFont
                                            >
                                                {totalLabel.fieldId
                                                    ? `Total ${getFieldLabel(totalLabel.fieldId)}`
                                                    : shuziBiTranslate("lightdash:ui_total_03eece5a")}
                                            </Table.CellHead>
                                        ) : (
                                            <Table.Cell
                                                key={`footer-total-${totalRowIndex}-${totalColIndex}`}
                                                className={
                                                    footerStickyProps.className
                                                }
                                                style={footerStickyProps.style}
                                                isMinimal={isMinimal}
                                            />
                                        );
                                    },
                                )}

                                {row.map((total, totalColIndex) => {
                                    const value = data.pivotConfig.metricsAsRows
                                        ? getMetricAsRowColumnTotalValueFromAxis(
                                              total,
                                              totalRowIndex,
                                          )
                                        : getColumnTotalValueFromAxis(
                                              total,
                                              totalColIndex,
                                          );
                                    return value ? (
                                        <Table.CellHead
                                            key={`column-total-${totalRowIndex}-${totalColIndex}`}
                                            withAlignRight
                                            isMinimal={isMinimal}
                                            withBoldFont
                                            withValue={value.formatted}
                                            {...getPivotCellInteractionProps({
                                                enabled: enableContextMenu,
                                                withInteractions: true,
                                                withMenu: (
                                                    {
                                                        isOpen,
                                                        onClose,
                                                        onCopy,
                                                    }: MenuCallbackProps,
                                                    render: RenderCallback,
                                                ) => (
                                                    <TotalCellMenu
                                                        opened={isOpen}
                                                        onClose={onClose}
                                                        onCopy={onCopy}
                                                    >
                                                        {render()}
                                                    </TotalCellMenu>
                                                ),
                                            })}
                                        >
                                            {value.formatted}
                                        </Table.CellHead>
                                    ) : columnTotalsError ? (
                                        <Table.CellHead
                                            key={`column-total-${totalRowIndex}-${totalColIndex}`}
                                            withAlignRight
                                            isMinimal={isMinimal}
                                        >
                                            <TotalCalculationErrorCell
                                                error={columnTotalsError}
                                            />
                                        </Table.CellHead>
                                    ) : isColumnTotalsLoading ? (
                                        <Table.CellHead
                                            key={`column-total-${totalRowIndex}-${totalColIndex}`}
                                            withAlignRight
                                            isMinimal={isMinimal}
                                        >
                                            <Skeleton
                                                height={16}
                                                width="min(60%, 50px)"
                                                ml="auto"
                                            />
                                        </Table.CellHead>
                                    ) : (
                                        <Table.Cell
                                            key={`footer-total-${totalRowIndex}-${totalColIndex}`}
                                            isMinimal={isMinimal}
                                        />
                                    );
                                })}

                                {hasRowTotals
                                    ? data.rowTotalFields?.[0].map(
                                          (_, index) => {
                                              const metricIndex = data
                                                  .pivotConfig.metricsAsRows
                                                  ? totalRowIndex
                                                  : index;
                                              const value =
                                                  getGrandTotalValueFromAxis(
                                                      data.grandTotals?.[
                                                          metricIndex
                                                      ],
                                                      metricIndex,
                                                  );
                                              return value ? (
                                                  <Table.CellHead
                                                      key={`grand-total-${totalRowIndex}-${index}`}
                                                      withAlignRight
                                                      isMinimal={isMinimal}
                                                      withBoldFont
                                                      withValue={
                                                          value.formatted
                                                      }
                                                      {...getPivotCellInteractionProps(
                                                          {
                                                              enabled:
                                                                  enableContextMenu,
                                                              withInteractions: true,
                                                              withMenu: (
                                                                  {
                                                                      isOpen,
                                                                      onClose,
                                                                      onCopy,
                                                                  }: MenuCallbackProps,
                                                                  render: RenderCallback,
                                                              ) => (
                                                                  <TotalCellMenu
                                                                      opened={
                                                                          isOpen
                                                                      }
                                                                      onClose={
                                                                          onClose
                                                                      }
                                                                      onCopy={
                                                                          onCopy
                                                                      }
                                                                  >
                                                                      {render()}
                                                                  </TotalCellMenu>
                                                              ),
                                                          },
                                                      )}
                                                  >
                                                      {value.formatted}
                                                  </Table.CellHead>
                                              ) : grandTotalsError ? (
                                                  <Table.CellHead
                                                      key={`grand-total-${totalRowIndex}-${index}`}
                                                      withAlignRight
                                                      isMinimal={isMinimal}
                                                  >
                                                      <TotalCalculationErrorCell
                                                          error={
                                                              grandTotalsError
                                                          }
                                                      />
                                                  </Table.CellHead>
                                              ) : isGrandTotalsLoading ? (
                                                  <Table.CellHead
                                                      key={`grand-total-${totalRowIndex}-${index}`}
                                                      withAlignRight
                                                      isMinimal={isMinimal}
                                                  >
                                                      <Skeleton
                                                          height={16}
                                                          width="min(60%, 50px)"
                                                          ml="auto"
                                                      />
                                                  </Table.CellHead>
                                              ) : (
                                                  <Table.Cell
                                                      key={`footer-empty-${totalRowIndex}-${index}`}
                                                      isMinimal={isMinimal}
                                                  />
                                              );
                                          },
                                      )
                                    : null}
                            </Table.Row>
                        );
                    })}
                </Table.Footer>
            ) : null}
        </Table>
    );
};

export default PivotTable;
