// @ts-nocheck
import {
    buildPivotRowTotalKey,
    formatItemValue,
    getSubtotalKey,
    isCustomDimension,
    isDimension,
    isField,
    normalizePivotMatchRaw,
    type ItemsMap,
    type GroupedPivotRowSubtotals,
    type MergeColumnTotal,
    type ParametersValuesMap,
    type ResultRow,
    type ResultValue,
} from '@lightdash/common';
import { Skeleton, Text } from '@mantine/core';
import { captureException } from '@sentry/react';
import type { CellContext } from '@tanstack/react-table';
import {
    TableHeaderBoldLabel,
    TableHeaderLabelContainer,
    TableHeaderRegularLabel,
} from '../../components/common/Table/Table.styles';
import TotalCalculationErrorCell from '../../components/common/Table/TotalCalculationErrorCell';
import TotalFromSourceCell from '../../components/common/Table/TotalFromSourceCell';
import TotalNotComputableCell from '../../components/common/Table/TotalNotComputableCell';
import {
    columnHelper,
    type TableColumn,
    type TableHeader,
} from '../../components/common/Table/types';
import { canHaveWarehouseTotal } from '../../utils/canHaveWarehouseTotal';
import { getFormattedValueCell } from '../useColumns';

type Args = {
    itemsMap: ItemsMap;
    selectedItemIds: string[];
    isColumnVisible: (key: string) => boolean;
    isColumnFrozen: (key: string) => boolean;
    getColumnWidth: (key: string) => number | undefined;
    showTableNames: boolean;
    getFieldLabelOverride: (key: string) => string | undefined;
    columnOrder: string[];
    totals?: Record<string, number>;
    totalsLoading?: boolean;
    totalsError?: unknown;

    isMergedResult?: boolean;

    mergeColumnTotals?: Record<string, MergeColumnTotal>;
    groupedSubtotals?: Record<string, Record<string, number>[]>;
    subtotalsLoading?: boolean;
    subtotalsError?: unknown;
    parameters?: ParametersValuesMap;
};

export function getGroupingValuesAndSubtotalKey(
    info: Pick<CellContext<ResultRow, unknown>, 'row' | 'table'>,
) {
    const groupingDimensions = info.table
        .getState()
        .grouping.slice(0, info.row.depth + 1);

    if (!groupingDimensions.length) {
        return;
    }


    const groupingValues = Object.fromEntries(
        groupingDimensions.map((d) => [
            d,
            info.row.getGroupingValue(d) as ResultRow[number] | undefined,
        ]),
    );


    const subtotalGroupKey = getSubtotalKey(groupingDimensions);

    return { groupingValues, subtotalGroupKey };
}


export function findMatchingSubtotal(
    records: Record<string, number>[] | undefined,
    groupingValues: Record<string, { value: ResultValue } | undefined>,
    pivotedHeaderValues: Record<string, ResultValue>,
): Record<string, number> | undefined {
    return records?.find((sub) => {
        try {
            return (
                Object.keys(groupingValues).every(
                    (key) =>
                        normalizePivotMatchRaw(
                            groupingValues[key]?.value.raw,
                        ) === normalizePivotMatchRaw(sub[key]),
                ) &&
                Object.keys(pivotedHeaderValues).every(
                    (key) =>
                        normalizePivotMatchRaw(
                            pivotedHeaderValues[key]?.raw,
                        ) === normalizePivotMatchRaw(sub[key]),
                )
            );
        } catch (e) {
            captureException(e);
            return false;
        }
    });
}

export function getSubtotalValueFromGroup(
    subtotal: Record<string, number> | undefined,
    columnId: string,
): number | null | undefined {


    if (subtotal === undefined) {
        return undefined;
    }

    const subtotalColumnIds = Object.keys(subtotal);




    if (!subtotalColumnIds.includes(columnId)) {
        return null;
    }



    return subtotal[columnId] ?? undefined;
}

export function getRowSubtotalValue(
    groupedRowSubtotals: GroupedPivotRowSubtotals | undefined,
    subtotalGroupKey: string,
    groupingValues: Record<string, { value: ResultValue } | undefined>,
    metricFieldId: string | undefined,
): number | null | undefined {
    if (!groupedRowSubtotals || !metricFieldId) return undefined;

    const subtotalRow =
        groupedRowSubtotals[subtotalGroupKey]?.[
            buildPivotRowTotalKey(
                Object.entries(groupingValues).map(([fieldId, value]) => [
                    fieldId,
                    value?.value.raw,
                ]),
            )
        ];
    if (!subtotalRow) return undefined;

    const total =
        subtotalRow[`${metricFieldId}_any`] ?? subtotalRow[metricFieldId];
    return typeof total === 'number' ? total : null;
}

const getImageSize = (item: ItemsMap[string] | undefined) => {
    if (isDimension(item) && item.image?.url) {
        const defaultWidth = 100;
        const defaultPadding = 8 * 2;
        const width = (item.image?.width || defaultWidth) + defaultPadding;

        return {
            style: {
                width,
                minWidth: width,
                maxWidth: width,
            },
        };
    }
    return {};
};

const getColumnWidthMeta = (width: number | undefined) => {
    if (width === undefined) return {};
    return {
        width,
        style: {
            width,
            minWidth: width,
            maxWidth: width,
        },
    };
};

const getDataAndColumns = ({
    itemsMap,
    selectedItemIds,
    isColumnVisible,
    isColumnFrozen,
    getColumnWidth,
    showTableNames,
    getFieldLabelOverride,
    columnOrder,
    totals,
    totalsLoading,
    totalsError,
    isMergedResult,
    mergeColumnTotals = {},
    groupedSubtotals,
    subtotalsLoading,
    subtotalsError,
    parameters,
}: Args): Array<TableHeader | TableColumn> => {

    const uniqueColumnOrder = [...new Set(columnOrder)];

    if (uniqueColumnOrder.length !== columnOrder.length) {
        console.warn(
            'Duplicate columns in columnOrder',
            columnOrder,
            uniqueColumnOrder,
        );
        captureException(new Error('Duplicate columns in columnOrder'), {
            level: 'error',
            tags: { errorType: 'duplicateColumns' },
            extra: { columnOrder, uniqueColumnOrder },
        });
    }

    return uniqueColumnOrder.reduce<Array<TableHeader | TableColumn>>(
        (acc, itemId) => {
            const item = itemsMap[itemId] as
                | (typeof itemsMap)[number]
                | undefined;

            if (!selectedItemIds.includes(itemId)) {
                return acc;
            }
            const headerOverride = getFieldLabelOverride(itemId);

            const column: TableHeader | TableColumn = columnHelper.accessor(
                (row: ResultRow) => row[itemId],
                {
                    id: itemId,
                    header: () => (
                        <TableHeaderLabelContainer>
                            {!!headerOverride ? (
                                <TableHeaderBoldLabel>
                                    {headerOverride}
                                </TableHeaderBoldLabel>
                            ) : isField(item) ? (
                                <>
                                    {showTableNames && (
                                        <TableHeaderRegularLabel>
                                            {item.tableLabel}{' '}
                                        </TableHeaderRegularLabel>
                                    )}

                                    <TableHeaderBoldLabel>
                                        {item.label}
                                    </TableHeaderBoldLabel>
                                </>
                            ) : isCustomDimension(item) ? (
                                <TableHeaderBoldLabel>
                                    {item.name}
                                </TableHeaderBoldLabel>
                            ) : (
                                <TableHeaderBoldLabel>
                                    {item && 'displayName' in item
                                        ? item.displayName
                                        : 'Undefined'}
                                </TableHeaderBoldLabel>
                            )}
                        </TableHeaderLabelContainer>
                    ),
                    cell: (info) => getFormattedValueCell(info, parameters),

                    footer: () => {
                        const mergeTotal = mergeColumnTotals[itemId];
                        if (totals?.[itemId] !== undefined) {
                            const value = formatItemValue(
                                item,
                                totals[itemId],
                                false,
                                parameters,
                            );
                            return mergeTotal?.from === 'sourceQuery' ? (
                                <TotalFromSourceCell
                                    value={value}
                                    sourceLabel={mergeTotal.sourceLabel}
                                />
                            ) : (
                                value
                            );
                        }
                        if (
                            isMergedResult &&
                            canHaveWarehouseTotal(item) &&
                            mergeTotal?.from === null
                        ) {
                            return (
                                <TotalNotComputableCell
                                    reason={mergeTotal.reason}
                                />
                            );
                        }
                        if (totalsError && canHaveWarehouseTotal(item)) {
                            return (
                                <TotalCalculationErrorCell
                                    error={totalsError}
                                />
                            );
                        }
                        if (totalsLoading && canHaveWarehouseTotal(item)) {
                            return (
                                <Skeleton
                                    height={16}
                                    width="min(60%, 50px)"
                                    ml="auto"
                                />
                            );
                        }
                        return null;
                    },
                    meta: {
                        item,
                        labelOverride: headerOverride,
                        isVisible: isColumnVisible(itemId),
                        frozen: isColumnFrozen(itemId),

                        ...getImageSize(item),
                        ...getColumnWidthMeta(getColumnWidth(itemId)),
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


                            const subtotal = findMatchingSubtotal(
                                groupedSubtotals?.[subtotalGroupKey],
                                groupingValues,
                                {},
                            );

                            const subtotalValue = getSubtotalValueFromGroup(
                                subtotal,
                                info.column.id,
                            );

                            if (subtotalValue === null) {
                                return null;
                            }

                            if (
                                subtotalValue === undefined &&
                                subtotalsError &&
                                canHaveWarehouseTotal(item)
                            ) {
                                return (
                                    <TotalCalculationErrorCell
                                        error={subtotalsError}
                                    />
                                );
                            }

                            if (
                                subtotalValue === undefined &&
                                subtotalsLoading &&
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
            return [...acc, column];
        },
        [],
    );
};

export default getDataAndColumns;
