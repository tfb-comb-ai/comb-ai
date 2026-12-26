// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    convertFormattedValue,
    DimensionType,
    formatItemValue,
    getErrorMessage,
    getItemId,
    getItemMap,
    getMergeColumnTotals,
    getMetricOverridesWithPopInheritance,
    isCustomDimension,
    isDimension,
    MERGE_TABLE_NAME,
    isField,
    isMetric,
    isNumericItem,
    isResultValue,
    QueryHistoryStatus,
    renderRichTextTemplate,
    renderTemplatedUrl,
    type AdditionalMetric,
    type CustomDimension,
    type Dimension,
    type Field,
    type ItemsMap,
    type Metric,
    type ParametersValuesMap,
    type RawResultRow,
    type ResultRow,
    type ResultValue,
    type TableCalculation,
} from '@lightdash/common';
import { Group, Skeleton, Tooltip } from '@mantine/core';
import { IconExclamationCircle, IconKey } from '@tabler/icons-react';
import { type CellContext } from '@tanstack/react-table';
import omit from 'lodash/omit';
import { useMemo } from 'react';
import { JsonCellPreview } from '../components/common/JsonViewer/JsonCellViewer';
import {
    getJsonCellValue,
    getJsonLikeString,
} from '../components/common/JsonViewer/utils';
import MantineIcon from '../components/common/MantineIcon';
import {
    BrokenImageCell,
    ImageCell,
} from '../components/common/Table/ImageCell';
import RichTextCell from '../components/common/Table/RichTextCell';
import {
    TableHeaderBoldLabel,
    TableHeaderLabelContainer,
    TableHeaderRegularLabel,
} from '../components/common/Table/Table.styles';
import TotalCalculationErrorCell from '../components/common/Table/TotalCalculationErrorCell';
import TotalFromSourceCell from '../components/common/Table/TotalFromSourceCell';
import TotalNotComputableCell from '../components/common/Table/TotalNotComputableCell';
import {
    columnHelper,
    type TableColumn,
} from '../components/common/Table/types';
import { formatRowValueFromWarehouse } from '../components/DataViz/formatters/formatRowValueFromWarehouse';
import {
    selectAdditionalMetrics,
    selectCustomDimensions,
    selectMetricOverrides,
    selectParameters,
    selectSorts,
    selectTableCalculations,
    selectTableName,
    useExplorerSelector,
} from '../features/explorer/store';
import provenanceStyles from '../features/mergeQuery/components/MergeColumnProvenance.module.css';
import { useMergeSafe } from '../features/mergeQuery/context/useMerge';
import { getMergeFieldProvenance } from '../features/mergeQuery/utils/getMergeFieldProvenance';
import { canHaveWarehouseTotal } from '../utils/canHaveWarehouseTotal';
import { getFieldColors } from '../utils/fieldColors';
import { TableCellBar } from './TableCellBar';
import {
    useAsyncCalculateTotal,
    useColumnTotalsEnabledByDefault,
} from './useAsyncCalculateTotal';
import { useExplore } from './useExplore';
import { useExplorerQuery } from './useExplorerQuery';

export { getJsonCellValue, getJsonLikeString };

export const formatCellContent = (
    data?: { value: ResultValue },
    item?: Field | AdditionalMetric | TableCalculation | CustomDimension,
    parameters?: ParametersValuesMap,
) => {
    if (!data) return '-';



    const hasParameterFormat =
        item &&
        'format' in item &&
        typeof item.format === 'string' &&
        (item.format.includes('${ld.parameters') ||
            item.format.includes('${lightdash.parameters'));

    if (hasParameterFormat && parameters) {
        return formatItemValue(item, data.value.raw, false, parameters);
    }


    return data.value.formatted ?? '-';
};







export const formatResultsTableCell = (
    data: { value: ResultValue } | undefined,
    item:
        | Field
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | undefined,
    parameters: ParametersValuesMap | undefined,
    timezone: string | undefined,
): string => {
    if (!data) return '-';

    if (
        isField(item) &&
        (item.type === DimensionType.DATE ||
            item.type === DimensionType.TIMESTAMP)
    ) {
        return data.value.formatted;
    }

    return formatItemValue(item, data.value.raw, false, parameters, timezone);
};

const getResultJsonCellValue = (
    cellValue: { value: ResultValue } | undefined,
) => {
    if (!cellValue) return;

    return getJsonCellValue(cellValue.value.raw);
};

const isBarDisplay = (
    info:
        | CellContext<ResultRow, { value: ResultValue }>
        | CellContext<RawResultRow, string>,
) => {
    const minMaxMap = info.table?.options.meta?.minMaxMap;
    const columnProperties = info.table?.options.meta?.columnProperties;



    const item = info.column.columnDef.meta?.item;
    const baseFieldId = item ? getItemId(item) : info.column.id;
    const displayStyle = columnProperties?.[baseFieldId]?.displayStyle;

    return minMaxMap && displayStyle === 'bar';
};

const formatBarDisplayCell = (
    info:
        | CellContext<ResultRow, { value: ResultValue }>
        | CellContext<RawResultRow, string>,
    parameters?: ParametersValuesMap,
) => {
    const cellValue = info.getValue();
    const columnId = info.column.id;
    const columnProperties = info.table?.options.meta?.columnProperties;
    const minMaxMap = info.table?.options.meta?.minMaxMap;



    const item = info.column.columnDef.meta?.item;
    const baseFieldId = item ? getItemId(item) : columnId;

    const color =
        columnProperties?.[baseFieldId]?.color ??
        columnProperties?.[columnId]?.color;

    const negativeColor =
        columnProperties?.[baseFieldId]?.negativeColor ??
        columnProperties?.[columnId]?.negativeColor;

    let formatted, value: number;

    if (isResultValue(cellValue)) {

        const rawValue = cellValue.value.raw;
        value = typeof rawValue === 'number' ? rawValue : Number(rawValue);
        formatted = cellValue.value.formatted;


        if (Number.isNaN(value)) {
            return formatCellContent(cellValue, item, parameters);
        }
    } else {
        value = Number(cellValue);
        formatted = formatRowValueFromWarehouse(cellValue);
    }




    const minMax = minMaxMap[baseFieldId] ?? minMaxMap[columnId];



    if (!minMax) {

        if (isResultValue(cellValue)) {
            return formatCellContent(cellValue, item, parameters);
        } else {

            return <span>{formatted}</span>;
        }
    }




    const convertedValue = convertFormattedValue(value, item);
    const numericConvertedValue =
        typeof convertedValue === 'number' ? convertedValue : value;



    const barLabelMaxMap = info.table?.options.meta?.barLabelMaxMap;
    const maxLabel =
        barLabelMaxMap?.[columnId] ??
        barLabelMaxMap?.[baseFieldId] ??
        formatted;

    return (
        <TableCellBar
            value={numericConvertedValue}
            formatted={formatted}
            maxLabel={maxLabel}
            min={minMax.min}
            max={minMax.max}
            color={color}
            negativeColor={negativeColor}
        />
    );
};

const formatRichTextCell = (
    item: Dimension | Metric,
    info:
        | CellContext<ResultRow, { value: ResultValue }>
        | CellContext<RawResultRow, string>,
) => {
    const cellValue = info.getValue();


    if (!isResultValue(cellValue)) {

        return <span style={{ color: '#999' }}>-</span>;
    }

    const value = (cellValue as { value: ResultValue }).value;


    const row = info.row
        ? info.row
              .getAllCells()
              .reduce<Record<string, Record<string, ResultValue>>>(
                  (acc, rowCell) => {
                      const cellItem = rowCell.column.columnDef.meta?.item;
                      const rowCellValue = rowCell.getValue();


                      const cellResultValue = isResultValue(rowCellValue)
                          ? (rowCellValue as { value: ResultValue }).value
                          : {
                                raw: rowCellValue,
                                formatted: String(rowCellValue),
                            };

                      if (cellItem && isField(cellItem) && cellResultValue) {
                          acc[cellItem.table] = acc[cellItem.table] || {};
                          acc[cellItem.table][cellItem.name] = cellResultValue;
                      }
                      return acc;
                  },
                  {},
              )
        : {};

    try {

        // eslint-disable-next-line testing-library/render-result-naming-convention
        const processedContent = renderRichTextTemplate(
            item.richText || '',
            value,
            row,
        );

        return <RichTextCell content={processedContent} />;
    } catch (error) {
        const errorMessage =
            error instanceof Error ? error.message : String(error);


        if (!errorMessage.includes('undefined variable')) {
            console.error(
                `Error processing rich text template for ${item.name}: ${errorMessage}`,
                { template: item.richText, value, row },
            );
        }

        return <span>{value.formatted}</span>;
    }
};

const formatImageCell = (
    item: Dimension,
    info:
        | CellContext<ResultRow, { value: ResultValue }>
        | CellContext<RawResultRow, string>,
) => {

    const cellValue = info.getValue();
    const value: ResultValue = isResultValue(cellValue)
        ? cellValue.value
        : { raw: cellValue, formatted: String(cellValue) };

    const urlTemplate = item.image?.url || '';



    const needsRowContext =
        urlTemplate.includes('${') &&
        !urlTemplate.match(/^\$\{value\.(raw|formatted)\}$/);







    const row = needsRowContext
        ? info.row
              .getAllCells()
              .reduce<Record<string, Record<string, ResultValue>>>(
                  (acc, rowCell) => {
                      const cellItem = rowCell.column.columnDef.meta?.item;
                      const rowCellValue = rowCell.getValue();


                      const cellResultValue = isResultValue(rowCellValue)
                          ? (rowCellValue as { value: ResultValue }).value
                          : {
                                raw: rowCellValue,
                                formatted: String(rowCellValue),
                            };

                      if (cellItem && isField(cellItem) && cellResultValue) {
                          acc[cellItem.table] = acc[cellItem.table] || {};
                          acc[cellItem.table][cellItem.name] = cellResultValue;
                      }
                      return acc;
                  },
                  {},
              )
        : {};

    try {

        // eslint-disable-next-line testing-library/render-result-naming-convention
        const processedUrl = renderTemplatedUrl(
            item.image?.url || '',
            value,
            row,
        );

        const imageUrl = new URL(processedUrl);
        if (!['http:', 'https:'].includes(imageUrl.protocol)) {
            console.error(`Invalid image protocol "${processedUrl}"`);
            return (
                <BrokenImageCell
                    imageUrl={processedUrl}
                    error={`Invalid image protocol`}
                />
            );
        }

        return <ImageCell item={item} imageUrl={imageUrl.href} />;
    } catch (error) {
        console.error(
            `Invalid image URL template "${item.image?.url}": ${error}`,
        );
        return (
            <BrokenImageCell
                imageUrl={item.image?.url || (value.raw as string)}
                error={getErrorMessage(error) as string}
            />
        );
    }
};

export const getFormattedValueCell = (
    info: CellContext<ResultRow, { value: ResultValue }>,
    parameters?: ParametersValuesMap,
    options?: { enableJsonViewer?: boolean },
) => {
    const cellValue = info.getValue();
    const item = info.column.columnDef.meta?.item;

    try {
        if (isBarDisplay(info)) return formatBarDisplayCell(info, parameters);
    } catch (error) {
        console.error(`Unable to format value for bar display cell ${error}`);
    }



    if (item && (isDimension(item) || isMetric(item)) && item.richText) {
        return formatRichTextCell(item, info);
    }


    if (item && isDimension(item) && item.image?.url && cellValue) {
        return formatImageCell(item, info);
    }

    if (options?.enableJsonViewer) {
        const jsonValue = getResultJsonCellValue(cellValue);
        if (jsonValue) {
            return <JsonCellPreview value={jsonValue} />;
        }
    }

    return formatCellContent(cellValue, item, parameters);
};

const getJsonFormattedValueCell = (
    info: CellContext<ResultRow, { value: ResultValue }>,
    parameters?: ParametersValuesMap,
) => getFormattedValueCell(info, parameters, { enableJsonViewer: true });

export const getValueCell = (
    info: CellContext<RawResultRow, string>,
    parameters?: ParametersValuesMap,
    options?: { enableJsonViewer?: boolean },
) => {
    const value = info.getValue();

    try {
        if (isBarDisplay(info)) return formatBarDisplayCell(info, parameters);
    } catch (error) {
        console.error(`Unable to get value for bar display cell ${error}`);
    }


    const item = info.column.columnDef.meta?.item;
    if (item && (isDimension(item) || isMetric(item)) && item.richText) {
        return formatRichTextCell(item, info);
    }


    if (item && isDimension(item) && item.image?.url) {
        return formatImageCell(item, info);
    }

    if (options?.enableJsonViewer) {
        const jsonValue = getJsonCellValue(value);
        if (jsonValue) {
            return <JsonCellPreview value={jsonValue} />;
        }
    }


    const formatted = formatRowValueFromWarehouse(value);
    return <span>{formatted}</span>;
};

export const getJsonValueCell = (
    info: CellContext<RawResultRow, string>,
    parameters?: ParametersValuesMap,
) => getValueCell(info, parameters, { enableJsonViewer: true });

export const useColumns = (): TableColumn[] => {
const shuziBiLocale = shuziBiUseLocale();

    const tableName = useExplorerSelector(selectTableName);
    const tableCalculations = useExplorerSelector(selectTableCalculations);
    const customDimensions = useExplorerSelector(selectCustomDimensions);
    const additionalMetrics = useExplorerSelector(selectAdditionalMetrics);
    const sorts = useExplorerSelector(selectSorts);
    const metricOverrides = useExplorerSelector(selectMetricOverrides);

    const {
        activeFields: exploreActiveFields,
        query,
        queryResults,
        unpivotedQueryResults,
        unpivotedEnabled,
        validQueryArgs,
        projectUuid,
    } = useExplorerQuery();




    const mergeResults = useMergeSafe()?.mergeResults ?? null;
    const mergeSourceLabels = useMemo(() => {
        if (!mergeResults) return {};

        return Object.entries(mergeResults.fieldOrigins).reduce<
            Record<string, string>
        >((labels, [fieldId, origin]) => {
            const item = mergeResults.fields[fieldId];
            if (origin.kind === 'source' && isField(item)) {
                labels[origin.sourceId] = item.tableLabel;
            }
            return labels;
        }, {});
    }, [mergeResults]);
    const activeFields = useMemo(
        () =>
            mergeResults
                ? new Set(mergeResults.columnOrder)
                : exploreActiveFields,
        [mergeResults, exploreActiveFields],
    );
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
    const resultsMetricQuery =
        mergeResults?.metricQuery ?? query.data?.metricQuery;
    const resultsFields = mergeResults?.fields ?? query.data?.fields;

    const parameters = useExplorerSelector(selectParameters);


    const timezone = query.data?.resolvedTimezone ?? undefined;

    const { data: exploreData } = useExplore(tableName, {
        refetchOnMount: false,
    });

    const hasNoActiveFields = activeFields.size === 0;



    const baseItemsMap = useMemo<ItemsMap | undefined>(() => {
        if (hasNoActiveFields) return;
        if (mergeResults) return mergeResults.fields;
        if (!exploreData) return;

        const baseFields = getItemMap(
            exploreData,
            additionalMetrics,
            tableCalculations,
            customDimensions,
        );

        return {
            ...baseFields,
            ...(resultsFields || {}),
        };
    }, [
        hasNoActiveFields,
        mergeResults,
        resultsFields,
        exploreData,
        additionalMetrics,
        tableCalculations,
        customDimensions,
    ]);


    const itemsMap = useMemo<ItemsMap | undefined>(() => {
        if (!baseItemsMap) return;


        if (!metricOverrides || Object.keys(metricOverrides).length === 0) {
            return baseItemsMap;
        }


        const resolvedMetricOverrides = getMetricOverridesWithPopInheritance({
            metricOverrides,
            additionalMetrics,
        });


        return Object.fromEntries(
            Object.entries(baseItemsMap).map(([key, value]) => {
                const isFromResults = resultsFields && key in resultsFields;
                if (isFromResults) {
                    return [key, value];
                }

                const override = resolvedMetricOverrides[key];
                if (!override) return [key, value];

                const itemWithoutLegacyFormat = omit(value, [
                    'format',
                    'round',
                ]);
                return [
                    key,
                    {
                        ...itemWithoutLegacyFormat,
                        ...override,
                    },
                ];
            }),
        );
    }, [baseItemsMap, metricOverrides, resultsFields, additionalMetrics]);

    const { activeItemsMap, invalidActiveItems } = useMemo<{
        activeItemsMap: ItemsMap;
        invalidActiveItems: string[];
    }>(() => {
        if (!itemsMap) {
            return { activeItemsMap: {}, invalidActiveItems: [] };
        }

        const result: {
            activeItemsMap: ItemsMap;
            invalidActiveItems: string[];
        } = {
            activeItemsMap: {},
            invalidActiveItems: [],
        };


        for (const fieldId of activeFields) {
            const item = itemsMap[fieldId];
            if (item) {
                result.activeItemsMap[fieldId] = item;
            } else {
                result.invalidActiveItems.push(fieldId);
            }
        }

        return result;
    }, [itemsMap, activeFields]);



    const mergeTotalsSource = mergeResults
        ? (mergeResults.unpivotedResults ?? mergeResults.results)
        : null;
    const sourceQueryUuid =
        mergeTotalsSource?.queryUuid ??
        (unpivotedEnabled
            ? unpivotedQueryResults.queryUuid
            : queryResults.queryUuid);
    const sourceQueryStatus =
        mergeTotalsSource?.queryStatus ??
        (unpivotedEnabled
            ? unpivotedQueryResults.queryStatus
            : queryResults.queryStatus);

    const isInitialQueryReady = sourceQueryStatus === QueryHistoryStatus.READY;
    const hasMetricFields = !!resultsMetricQuery?.metrics.length;


    const totalsEnabledByDefault = useColumnTotalsEnabledByDefault(projectUuid);
    const {
        data: totals,
        error: totalsError,
        isFetching: isCalculatingTotals,
    } = useAsyncCalculateTotal({
        projectUuid,
        sourceQueryUuid,
        enabled:
            isInitialQueryReady &&
            !!sourceQueryUuid &&
            hasMetricFields &&
            totalsEnabledByDefault,
        invalidateCache: validQueryArgs?.invalidateCache,
    });

    return useMemo(() => {
        if (hasNoActiveFields) {
            return [];
        }

        const hasJoins = (exploreData?.joinedTables || []).length > 0;

        const validColumns = Object.entries(activeItemsMap).reduce<
            TableColumn[]
        >((acc, [fieldId, item]) => {
            const sortIndex = sorts.findIndex((sf) => fieldId === sf.fieldId);
            const isFieldSorted = sortIndex !== -1;
            const fieldColors = getFieldColors(item);
            const mergeOrigin = mergeResults?.fieldOrigins[fieldId];


            const isMergeJoinKey =
                !!mergeResults &&
                isField(item) &&
                item.table === MERGE_TABLE_NAME &&
                isDimension(item);
            const showTablePrefix = hasJoins || !!mergeResults;
            const column: TableColumn = columnHelper.accessor(
                (row) => row[fieldId],
                {
                    id: fieldId,
                    header: () => (
                        <TableHeaderLabelContainer
                            color={fieldColors.columnHeaderColor}
                            className={
                                mergeResults
                                    ? provenanceStyles.header
                                    : undefined
                            }
                        >
                            {isField(item) ? (
                                <>
                                    {isMergeJoinKey && (
                                        <MantineIcon
                                            icon={IconKey}
                                            size="sm"
                                            color="gray.6"
                                        />
                                    )}
                                    {showTablePrefix && !isMergeJoinKey && (
                                        <TableHeaderRegularLabel>
                                            {mergeOrigin?.kind === 'source' ? (
                                                <span
                                                    className={
                                                        provenanceStyles.source
                                                    }
                                                >
                                                    {item.tableLabel}
                                                </span>
                                            ) : (
                                                item.tableLabel
                                            )}{' '}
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
                    cell: (
                        info: CellContext<ResultRow, { value: ResultValue }>,
                    ) => {
                        const cellValue = info.getValue();
                        const jsonValue = getResultJsonCellValue(cellValue);
                        if (jsonValue) {
                            return <JsonCellPreview value={jsonValue} />;
                        }

                        return formatResultsTableCell(
                            info.getValue(),
                            info.column.columnDef.meta?.item,
                            parameters,
                            timezone,
                        );
                    },
                    footer: () => {
                        const mergeTotal = mergeColumnTotals[fieldId];
                        if (totals?.[fieldId] !== undefined) {
                            const value = formatItemValue(
                                item,
                                totals[fieldId],
                                false,
                                parameters,
                                timezone,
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
                            mergeResults &&
                            totalsEnabledByDefault &&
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
                        if (
                            isCalculatingTotals &&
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
                        return null;
                    },
                    meta: {
                        item,
                        draggable: true,
                        frozen: false,
                        bgColor: fieldColors.bg,
                        headerContext: mergeOrigin
                            ? getMergeFieldProvenance(
                                  mergeOrigin,
                                  mergeSourceLabels,
                              )
                            : undefined,
                        sort: isFieldSorted
                            ? {
                                  sortIndex,
                                  sort: sorts[sortIndex],
                                  isMultiSort: sorts.length > 1,
                                  isNumeric: isNumericItem(item),
                              }
                            : undefined,
                    },
                },
            );

            return [...acc, column];
        }, []);

        const invalidColumns = invalidActiveItems.reduce<TableColumn[]>(
            (acc, fieldId) => {
                const column: TableColumn = columnHelper.accessor(
                    (row) => row[fieldId],
                    {
                        id: fieldId,
                        header: () => (
                            <Group gap="two">
                                <Tooltip
                                    label={shuziBiTranslate("lightdash:ui_this_field_was_not_found_in_the_dbt_project_5df668e1")}
                                    position="top"
                                >
                                    <MantineIcon
                                        display="inline"
                                        icon={IconExclamationCircle}
                                        color="yellow"
                                    />
                                </Tooltip>

                                <TableHeaderBoldLabel
                                    style={{ marginLeft: 10 }}
                                >
                                    {fieldId}
                                </TableHeaderBoldLabel>
                            </Group>
                        ),
                        cell: getJsonFormattedValueCell,
                        meta: {
                            isInvalidItem: true,
                        },
                    },
                );
                return [...acc, column];
            },
            [],
        );

        return [...validColumns, ...invalidColumns];
    }, [
        hasNoActiveFields,
        activeItemsMap,
        invalidActiveItems,
        sorts,
        totals,
        totalsError,
        isCalculatingTotals,
        totalsEnabledByDefault,
        exploreData,
        parameters,
        timezone,
        mergeResults,
        mergeSourceLabels,
        mergeColumnTotals,
    , shuziBiLocale]);
};
