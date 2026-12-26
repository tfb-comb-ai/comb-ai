// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ConditionalFormattingColorApplyTo,
    getConditionalFormattingColor,
    getConditionalFormattingConfig,
    getConditionalFormattingDescription,
    getConditionalFormattingTextStyle,
    getItemId,
    getReadableTextColor,
    getRowConditionalFormattingColor,
    getRowConditionalFormattingConfig,
    isNumericItem,
    type ConditionalFormattingColorRange,
    type ConditionalFormattingMinMax,
    type ConditionalFormattingRowFields,
    type ResultRow,
} from '@lightdash/common';
import {
    Center,
    Group,
    Loader,
    Skeleton,
    Button,
    Tooltip,
    useComputedColorScheme,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { flexRender, type Row } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import React, { useCallback, useEffect, useMemo, type FC } from 'react';
import {
    getColorFromRange,
    transformColorsForDarkMode,
} from '../../../../utils/colorUtils';
import { getConditionalRuleLabelFromItem } from '../../Filters/FilterInputs/utils';
import MantineIcon from '../../MantineIcon';
import {
    getRowSpanMerges,
    type RowSpanMerge,
} from '../../PivotTable/getRowSpanMerges';
import {
    FROZEN_COLUMN_BACKGROUND,
    SMALL_TEXT_LENGTH,
} from '../constants';
import { getGroupedDimensionColumnIds } from '../getGroupedDimensionColumnIds';
import { Tr } from '../Table.styles';
import { type TableContext } from '../types';
import { useTableContext } from '../useTableContext';
import { countSubRows } from '../utils';
import BodyCell from './BodyCell';
import { useTableDisplay } from '@/lightdash/adapter/table-display-context'; // SHUZI-PATCH

export const VirtualizedArea: FC<{ cellCount: number; padding: number }> = ({
    cellCount,
    padding,
}) => {
    return (
        <tr>
            {[...Array(cellCount)].map((_, index) => (
                <td
                    key={index}
                    style={{
                        height: `${padding}px`,
                        padding: 0, // SHUZI-PATCH
                        border: 0, boxSizing: 'border-box', // SHUZI-PATCH
                    }}
                />
            ))}
        </tr>
    );
};

interface TableRowProps {
    index: number;
    virtualIndex: number;
    row: Row<ResultRow>;
    measureElement: (node: HTMLElement | null) => void;
    cellContextMenu?: TableContext['cellContextMenu'];
    conditionalFormattings: TableContext['conditionalFormattings'];
    minMaxMap: TableContext['minMaxMap'];
    minimal?: boolean;


    rowSpanMergesByColumnId?: Map<string, RowSpanMerge[]> | null;
}

const TableRow: FC<TableRowProps> = ({
    row,
    index,
    virtualIndex,
    measureElement,
    cellContextMenu,
    conditionalFormattings,
    minMaxMap,
    minimal = false,
    rowSpanMergesByColumnId,
}) => {
    const colorScheme = useComputedColorScheme();
    const rowFields = useMemo(
        () =>
            row
                .getAllCells()
                .reduce<ConditionalFormattingRowFields>((acc, cell) => {
                    const meta = cell.column.columnDef.meta;
                    if (meta?.item) {
                        const cellValue = cell.getValue() as
                            | ResultRow[0]
                            | undefined;

                        acc[getItemId(meta.item)] = {
                            field: meta.item,
                            value: cellValue?.value?.raw,
                        };
                    }
                    return acc;
                }, {}),
        [row],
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

    const rowBackgroundColor = useMemo(
        () =>
            getRowConditionalFormattingColor({
                conditionalFormattings,
                rowFields,
                minMaxMap,
            }),
        [conditionalFormattings, rowFields, minMaxMap],
    );

    const rowConditionalFormattingConfig = useMemo(
        () =>
            getRowConditionalFormattingConfig({
                conditionalFormattings,
                rowFields,
                minMaxMap,
            }),
        [conditionalFormattings, rowFields, minMaxMap],
    );

    return (
        <Tr $index={index} ref={measureElement} data-index={virtualIndex}>
            {row.getVisibleCells().map((cell) => {
                const rowSpanMerge = rowSpanMergesByColumnId?.get(
                    cell.column.id,
                )?.[index];


                if (rowSpanMerge && !rowSpanMerge.isBlockStart) {
                    return null;
                }

                const meta = cell.column.columnDef.meta;
                const field = meta?.item;
                const cellValue = cell.getValue() as ResultRow[0] | undefined;

                const cellConditionalFormattingConfig =
                    getConditionalFormattingConfig({
                        field,
                        value: cellValue?.value?.raw,
                        minMaxMap,
                        conditionalFormattings,
                        rowFields,
                        applyTo: ConditionalFormattingColorApplyTo.CELL,
                    });
                const textConditionalFormattingConfig =
                    getConditionalFormattingConfig({
                        field,
                        value: cellValue?.value?.raw,
                        minMaxMap,
                        conditionalFormattings,
                        rowFields,
                        applyTo: ConditionalFormattingColorApplyTo.TEXT,
                    });

                const cellConditionalFormattingResult =
                    getConditionalFormattingColor({
                        field,
                        value: cellValue?.value?.raw,
                        minMaxMap,
                        config: cellConditionalFormattingConfig,
                        getColorFromRange: getEffectiveColorFromRange,
                    });
                const textConditionalFormattingResult =
                    getConditionalFormattingColor({
                        field,
                        value: cellValue?.value?.raw,
                        minMaxMap,
                        config: textConditionalFormattingConfig,
                        getColorFromRange: getEffectiveColorFromRange,
                    });


                let backgroundColor: string | undefined;
                if (cellConditionalFormattingResult) {
                    backgroundColor = cellConditionalFormattingResult.color;
                } else if (rowBackgroundColor) {
                    backgroundColor = rowBackgroundColor;
                } else if (meta?.frozen) {
                    backgroundColor = FROZEN_COLUMN_BACKGROUND;
                }

                const tooltipContent = [
                    getConditionalFormattingDescription(
                        field,
                        cellConditionalFormattingConfig,
                        rowFields,
                        getConditionalRuleLabelFromItem,
                    ),
                    getConditionalFormattingDescription(
                        field,
                        textConditionalFormattingConfig,
                        rowFields,
                        getConditionalRuleLabelFromItem,
                    ),
                ]
                    .filter(
                        (description, index, descriptions) =>
                            description &&
                            descriptions.indexOf(description) === index,
                    )
                    .join('; ');

                const toggleExpander = row.getToggleExpandedHandler();


                let fontColor: string | undefined;
                if (textConditionalFormattingResult) {
                    fontColor = textConditionalFormattingResult.color;
                } else if (cellConditionalFormattingResult) {
                    fontColor = getReadableTextColor(
                        cellConditionalFormattingResult.color,
                    );
                } else if (rowBackgroundColor) {
                    fontColor = getReadableTextColor(rowBackgroundColor);
                }

                const textStyle = getConditionalFormattingTextStyle([
                    cellConditionalFormattingConfig,
                    textConditionalFormattingConfig,
                    rowConditionalFormattingConfig,
                ]);

                const suppressContextMenu =
                    cell.getIsPlaceholder() || cell.getIsAggregated();

                return (
                    <BodyCell
                        minimal={minimal}
                        rowSpan={rowSpanMerge?.rowSpan}
                        key={cell.id}
                        style={meta?.style}
                        backgroundColor={backgroundColor}
                        fontColor={fontColor}
                        textStyle={textStyle}
                        className={meta?.className}
                        index={index}
                        cell={cell}
                        isNumericItem={
                            isNumericItem(meta?.item) &&
                            !(
                                meta?.item &&
                                'richText' in meta.item &&
                                meta.item.richText
                            )
                        }
                        hasData={!!meta?.item}
                        cellContextMenu={
                            suppressContextMenu ? undefined : cellContextMenu
                        }
                        isLargeText={
                            (cellValue?.value?.formatted || '').length >
                            SMALL_TEXT_LENGTH
                        }
                        tooltipContent={tooltipContent || undefined}
                    >
                        {cell.getIsGrouped() ? (
                            <Group gap="xxs">
                                <Button
                                    size="compact-xs"
                                    variant="subtle"
                                    styles={(theme) => ({
                                        root: {
                                            height: 'unset',
                                            paddingLeft: theme.spacing.two,
                                            paddingRight: theme.spacing.xxs,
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
                                        color: fontColor ?? 'inherit',
                                    }}
                                >
                                    ({countSubRows(row)})
                                </Button>
                                {flexRender(
                                    cell.column.columnDef.cell,
                                    cell.getContext(),
                                )}
                            </Group>
                        ) : cell.getIsAggregated() ? (
                            flexRender(
                                cell.column.columnDef.aggregatedCell ??
                                    cell.column.columnDef.cell,
                                cell.getContext(),
                            )
                        ) : cell.getIsPlaceholder() ? null : (
                            flexRender(
                                cell.column.columnDef.cell,
                                cell.getContext(),
                            )
                        )}
                    </BodyCell>
                );
            })}
        </Tr>
    );
};

const SCROLL_THRESHOLD = 100;

const VirtualizedTableBody: FC<{
    tableContainerRef: React.RefObject<HTMLDivElement | null>;
    minimal?: boolean;
    showSubtotals?: boolean;
    showRowGrouping?: boolean;
}> = ({ tableContainerRef, minimal, showSubtotals, showRowGrouping }) => {
const shuziBiLocale = shuziBiUseLocale();
    const { rowHeight, lineHeight, verticalPadding, horizontalPadding } = useTableDisplay(); // SHUZI-PATCH

    const {
        table,
        columns,
        cellContextMenu,
        conditionalFormattings,
        minMaxMap,
        isInfiniteScrollEnabled,
        isFetchingRows,
        fetchMoreRows,
    } = useTableContext();
    const { rows } = table.getRowModel();




    const groupingOnlyMode = !!showRowGrouping && !showSubtotals;
    const columnOrder = table.getState().columnOrder;
    const rowSpanMergesByColumnId = useMemo(() => {
        if (!groupingOnlyMode) return null;
        const groupedColumnIds = getGroupedDimensionColumnIds(
            columns,
            columnOrder,
        );
        if (groupedColumnIds.length === 0) return null;
        return getRowSpanMerges(
            rows.length,
            groupedColumnIds,
            (rowIndex, columnId) =>
                (
                    rows[rowIndex]?.getValue(columnId) as
                        | { value?: { raw?: unknown } }
                        | undefined
                )?.value?.raw,
        );
    }, [groupingOnlyMode, columns, columnOrder, rows]);

    const rowVirtualizer = useVirtualizer({
        getScrollElement: () => tableContainerRef.current,
        count: rows.length,
        estimateSize: () => rowHeight, // SHUZI-PATCH
        overscan: 25,
    });
    useEffect(() => { rowVirtualizer.measure(); }, [rowHeight, rowVirtualizer]); // SHUZI-PATCH

    useEffect(() => {
        const scrollElement = rowVirtualizer.scrollElement;







        if (
            isInfiniteScrollEnabled &&
            scrollElement &&
            rowVirtualizer.scrollOffset !== null &&
            rowVirtualizer.scrollOffset + scrollElement.clientHeight >=
                scrollElement.scrollHeight - SCROLL_THRESHOLD
        ) {
            fetchMoreRows();
        }
    }, [
        rowVirtualizer.scrollOffset,
        fetchMoreRows,
        isInfiniteScrollEnabled,
        rowVirtualizer.scrollElement,
    ]);

    const virtualRows = rowVirtualizer.getVirtualItems();
    const cellsCount = rows[0]?.getVisibleCells().length || 0;

    const measureElement = useCallback(
        (node: HTMLElement | null) => {
            rowVirtualizer.measureElement(node);
        },
        [rowVirtualizer],
    );

    const skeletonRows = useMemo(() => {
        const tableColumnsCount = table.getAllColumns().length;
        const pageSize = table.getState().pagination.pageSize;

        return Array.from({ length: pageSize }).map((_, index) => {
            return (
                <tr key={index}>
                    {Array.from({ length: tableColumnsCount }).map(
                        (__, colIdx) => (
                            <td key={colIdx} style={{ padding: `${verticalPadding}px ${horizontalPadding}px` }}> {/* SHUZI-PATCH */}
                                <Skeleton
                                    w="100%"
                                    h={lineHeight} // SHUZI-PATCH
                                />
                            </td>
                        ),
                    )}
                </tr>
            );
        });
    }, [table, lineHeight, verticalPadding, horizontalPadding]); // SHUZI-PATCH



    const paddingTop = virtualRows.length > 0 ? virtualRows[0]?.start || 0 : 0;
    const paddingBottom =
        virtualRows.length > 0
            ? rowVirtualizer.getTotalSize() -
              (virtualRows[virtualRows.length - 1]?.end || 0)
            : 0;




    if (groupingOnlyMode) {
        return (
            <tbody>
                {rows.map((row, index) => (
                    <TableRow
                        minimal={minimal}
                        key={index}
                        index={index}
                        virtualIndex={index}
                        measureElement={measureElement}
                        row={row}
                        cellContextMenu={cellContextMenu}
                        conditionalFormattings={conditionalFormattings}
                        minMaxMap={minMaxMap}
                        rowSpanMergesByColumnId={rowSpanMergesByColumnId}
                    />
                ))}
            </tbody>
        );
    }

    return (
        <tbody>
            {paddingTop > 0 && (
                <VirtualizedArea cellCount={cellsCount} padding={paddingTop} />
            )}

            {virtualRows.length === 0 && isFetchingRows
                ? skeletonRows
                : virtualRows.map((virtualRow) => {
                      const { index } = virtualRow;

                      if (
                          isFetchingRows &&
                          index + 1 === rows.length &&
                          isInfiniteScrollEnabled
                      ) {
                          return (
                              <tr
                                  key={index}
                                  data-index={virtualRow.index}
                                  ref={measureElement}
                              >
                                  <td
                                      colSpan={
                                          table.getVisibleFlatColumns().length
                                      }
                                  >
                                      <Center>
                                          <Tooltip
                                              position="top"
                                              label={shuziBiTranslate("lightdash:template_f875a558aaa5")}
                                          >
                                              <Loader size="xs" color="gray" />
                                          </Tooltip>
                                      </Center>
                                  </td>
                              </tr>
                          );
                      }

                      return (
                          <TableRow
                              minimal={minimal}
                              key={index}
                              index={index}
                              virtualIndex={virtualRow.index}
                              measureElement={measureElement}
                              row={rows[index]}
                              cellContextMenu={cellContextMenu}
                              conditionalFormattings={conditionalFormattings}
                              minMaxMap={minMaxMap}
                          />
                      );
                  })}

            {paddingBottom > 0 && (
                <VirtualizedArea
                    cellCount={cellsCount}
                    padding={paddingBottom}
                />
            )}
        </tbody>
    );
};

interface TableBodyProps {
    minimal?: boolean;
    tableContainerRef: React.RefObject<HTMLDivElement | null>;
    showSubtotals?: boolean;
    showRowGrouping?: boolean;
}

const TableBody: FC<TableBodyProps> = ({
    minimal,
    tableContainerRef,
    showSubtotals,
    showRowGrouping,
}) => {
    return (
        <VirtualizedTableBody
            tableContainerRef={tableContainerRef}
            minimal={minimal}
            showSubtotals={showSubtotals}
            showRowGrouping={showRowGrouping}
        />
    );
};

export default TableBody;
