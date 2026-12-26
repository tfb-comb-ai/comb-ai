// @ts-nocheck
import { type ItemsMap, type TableCalculation } from '../types/field';
import { type PivotData } from '../types/pivot';
import { type ResultRow } from '../types/results';
import { getPivotRowContextKey } from '../utils/conditionalFormatting';
import {
    SortByDirection,
    VizAggregationOptions,
    VizIndexType,
} from '../visualizations/types';
import {
    buildPivotRowTotalKey,
    convertSqlPivotedRowsToPivotData,
} from './pivotQueryResults';
import {
    COMPLEX_SQL_PIVOT_DETAILS,
    COMPLEX_SQL_PIVOTED_ROWS,
    EXPECTED_COMPLEX_PIVOT_DATA,
    EXPECTED_COMPLEX_PIVOT_DATA_WITH_METRICS_AS_ROWS,
    EXPECTED_PIVOT_DATA,
    EXPECTED_PIVOT_DATA_METRICS_AS_ROWS,
    EXPECTED_PIVOT_DATA_WITH_TOTALS,
    getFieldMock,
    SQL_PIVOT_DETAILS,
    SQL_PIVOTED_ROWS,
} from './pivotQueryResults.mock';





const buildWarehouseRowTotalsFromExpected = (
    expected: PivotData,
): Record<string, Record<string, number>> => {
    const map: Record<string, Record<string, number>> = {};
    const fields = expected.rowTotalFields ?? [];
    const lastFields = fields[fields.length - 1] ?? [];
    (expected.rowTotals ?? []).forEach((totalsRow, rowIndex) => {
        const indexCells = expected.indexValues[rowIndex] ?? [];
        const entries = indexCells
            .filter((cell) => cell.type === 'value')
            .map((cell): [string, unknown] => [
                cell.fieldId,
                cell.type === 'value' ? cell.value?.raw : undefined,
            ]);
        const key = buildPivotRowTotalKey(entries);
        if (!map[key]) map[key] = {};
        const labelCell = indexCells.find((cell) => cell.type === 'label');
        totalsRow.forEach((value, colIndex) => {
            if (typeof value !== 'number') return;
            const metricFieldId =
                labelCell?.fieldId ?? lastFields[colIndex]?.fieldId;
            if (metricFieldId) map[key][metricFieldId] = value;
        });
    });
    return map;
};




const buildWarehouseColumnTotalsFromExpected = (
    expected: PivotData,
): Record<string, number> => {
    const map: Record<string, number> = {};
    const { columnTotals, columnTotalFields, headerValues, pivotConfig } =
        expected;
    if (!columnTotals || !columnTotalFields) return map;

    const pivotValuesForColumn = (
        dimRows: PivotData['headerValues'],
        colIndex: number,
    ): string[] | undefined => {
        const values = dimRows.map((dimRow) => {
            const cell = dimRow[colIndex];
            return cell && cell.type === 'value'
                ? String(cell.value?.raw)
                : undefined;
        });
        return values.some((v) => v === undefined)
            ? undefined
            : (values as string[]);
    };

    const metricRow = headerValues[headerValues.length - 1] ?? [];
    const pivotDimRows = pivotConfig.metricsAsRows
        ? headerValues
        : headerValues.slice(0, -1);

    columnTotals.forEach((row, rowIndex) => {
        row.forEach((value, colIndex) => {
            if (typeof value !== 'number') return;
            const metricFieldId = pivotConfig.metricsAsRows
                ? columnTotalFields[rowIndex]?.find((f) => f?.fieldId)?.fieldId
                : metricRow[colIndex]?.fieldId;
            if (!metricFieldId) return;
            const pivotValues = pivotValuesForColumn(pivotDimRows, colIndex);
            if (!pivotValues) return;
            map[[metricFieldId, 'any', ...pivotValues].join('_')] = value;
        });
    });
    return map;
};

describe('convertSqlPivotedRowsToPivotData', () => {
    it('renders ordered row metrics once using the first pivot column value, including null', () => {
        const rowMetricIds = [
            'orders_total_order_amount',
            'orders_average_order_size',
        ];
        const pivotDetails = {
            ...SQL_PIVOT_DETAILS,
            valuesColumns: SQL_PIVOT_DETAILS.valuesColumns.flatMap(
                (column, columnIndex) => [
                    column,
                    ...rowMetricIds.map((metricId) => ({
                        ...column,
                        referenceField: metricId,
                        pivotColumnName: `${metricId}_${columnIndex}`,
                    })),
                ],
            ),
        };
        const rows = SQL_PIVOTED_ROWS.map((row, rowIndex) => ({
            ...row,
            ...Object.fromEntries(
                SQL_PIVOT_DETAILS.valuesColumns.flatMap((_, columnIndex) =>
                    rowMetricIds.map((metricId, metricIndex) => [
                        `${metricId}_${columnIndex}`,
                        {
                            value: {
                                raw:
                                    rowIndex === 0 && metricIndex === 0
                                        ? null
                                        : 1000 * (metricIndex + 1) +
                                          columnIndex,
                                formatted:
                                    rowIndex === 0 && metricIndex === 0
                                        ? '∅'
                                        : String(
                                              1000 * (metricIndex + 1) +
                                                  columnIndex,
                                          ),
                            },
                        },
                    ]),
                ),
            ),
        }));

        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                rowFieldIds: [
                    'orders_average_order_size',
                    'orders_order_date_year',
                    'orders_total_order_amount',
                ],
                columnOrder: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                    ...rowMetricIds,
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.indexValueTypes).toEqual([
            {
                type: 'metric',
                fieldId: 'orders_average_order_size',
            },
            {
                type: 'dimension',
                fieldId: 'orders_order_date_year',
            },
            {
                type: 'metric',
                fieldId: 'orders_total_order_amount',
            },
        ]);
        expect(result.indexValues[0]).toEqual([
            {
                type: 'value',
                fieldId: 'orders_average_order_size',
                value: { raw: 2000, formatted: '2000' },
                colSpan: 1,
            },
            {
                type: 'value',
                fieldId: 'orders_order_date_year',
                value: SQL_PIVOTED_ROWS[0].orders_order_date_year.value,
                colSpan: 1,
            },
            {
                type: 'value',
                fieldId: 'orders_total_order_amount',
                value: { raw: null, formatted: '∅' },
                colSpan: 1,
            },
        ]);
        expect(result.dataValues[0]).toEqual(
            SQL_PIVOT_DETAILS.valuesColumns.map(
                ({ pivotColumnName }) =>
                    SQL_PIVOTED_ROWS[0][pivotColumnName].value,
            ),
        );
        expect(result.headerValues.at(-1)).toEqual(
            SQL_PIVOT_DETAILS.valuesColumns.map(() => ({
                type: 'label',
                fieldId: 'payments_total_revenue',
            })),
        );
        expect(result.retrofitData.pivotColumnInfo.slice(0, 3)).toEqual([
            {
                fieldId: 'orders_average_order_size',
                baseId: undefined,
                underlyingId: undefined,
                columnType: 'indexValue',
            },
            {
                fieldId: 'orders_order_date_year',
                baseId: undefined,
                underlyingId: undefined,
                columnType: 'indexValue',
            },
            {
                fieldId: 'orders_total_order_amount',
                baseId: undefined,
                underlyingId: undefined,
                columnType: 'indexValue',
            },
        ]);
    });

    it('picks the row value from the lowest-columnIndex pivot column regardless of input order', () => {
        const rowMetricId = 'orders_total_order_amount';



        const rowMetricColumns = [3, 2, 1, 0].map((columnIndex) => ({
            ...SQL_PIVOT_DETAILS.valuesColumns[columnIndex],
            referenceField: rowMetricId,
            pivotColumnName: `${rowMetricId}_${columnIndex}`,
            columnIndex,
        }));
        const pivotDetails = {
            ...SQL_PIVOT_DETAILS,
            valuesColumns: [
                ...SQL_PIVOT_DETAILS.valuesColumns.map(
                    (column, columnIndex) => ({
                        ...column,
                        columnIndex,
                    }),
                ),
                ...rowMetricColumns,
            ],
        };
        const rows = SQL_PIVOTED_ROWS.map((row) => ({
            ...row,
            ...Object.fromEntries(
                [0, 1, 2, 3].map((columnIndex) => [
                    `${rowMetricId}_${columnIndex}`,
                    {
                        value: {
                            raw: (columnIndex + 1) * 10,
                            formatted: String((columnIndex + 1) * 10),
                        },
                    },
                ]),
            ),
        }));

        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                rowFieldIds: ['orders_order_date_year', rowMetricId],
                columnOrder: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                    rowMetricId,
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });



        expect(result.indexValues[0][1]).toEqual({
            type: 'value',
            fieldId: rowMetricId,
            value: { raw: 10, formatted: '10' },
            colSpan: 1,
        });
    });

    it('renders a table calculation once as an ordered pivot row', () => {
        const tableCalculation: TableCalculation = {
            name: 'revenue_growth',
            displayName: 'Revenue Growth',
            sql: '${payments_total_revenue} / LAG(${payments_total_revenue})',
        };
        const pivotDetails = {
            ...SQL_PIVOT_DETAILS,
            valuesColumns: SQL_PIVOT_DETAILS.valuesColumns.flatMap(
                (column, columnIndex) => [
                    column,
                    {
                        ...column,
                        referenceField: tableCalculation.name,
                        pivotColumnName: `${tableCalculation.name}_${columnIndex}`,
                    },
                ],
            ),
        };
        const rows = SQL_PIVOTED_ROWS.map((row, rowIndex) => ({
            ...row,
            ...Object.fromEntries(
                SQL_PIVOT_DETAILS.valuesColumns.map((_, columnIndex) => [
                    `${tableCalculation.name}_${columnIndex}`,
                    {
                        value: {
                            raw: rowIndex + columnIndex / 10,
                            formatted: `${rowIndex + columnIndex / 10}`,
                        },
                    },
                ]),
            ),
        }));

        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                rowFieldIds: ['orders_order_date_year', tableCalculation.name],
                columnOrder: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                    tableCalculation.name,
                ],
            },
            getField: (fieldId) =>
                fieldId === tableCalculation.name
                    ? tableCalculation
                    : getFieldMock(fieldId),
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.indexValueTypes).toEqual([
            {
                type: 'dimension',
                fieldId: 'orders_order_date_year',
            },
            {
                type: 'metric',
                fieldId: tableCalculation.name,
            },
        ]);
        expect(result.indexValues[0][1]).toEqual({
            type: 'value',
            fieldId: tableCalculation.name,
            value: { raw: 0, formatted: '0' },
            colSpan: 1,
        });
        expect(result.dataValues[0]).toEqual(
            SQL_PIVOT_DETAILS.valuesColumns.map(
                ({ pivotColumnName }) =>
                    SQL_PIVOTED_ROWS[0][pivotColumnName].value,
            ),
        );
    });

    it('supports moving every metric into pivot rows', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                rowFieldIds: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
                columnOrder: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.headerValues).toEqual([[]]);
        expect(result.dataColumnCount).toBe(0);
        expect(result.dataValues).toEqual([[], [], []]);
        expect(result.indexValues[0]).toEqual([
            {
                type: 'value',
                fieldId: 'orders_order_date_year',
                value: SQL_PIVOTED_ROWS[0].orders_order_date_year.value,
                colSpan: 1,
            },
            {
                type: 'value',
                fieldId: 'payments_total_revenue',
                value: {
                    raw: 493.78,
                    formatted: '493.78',
                },
                colSpan: 1,
            },
        ]);
        expect(result.retrofitData.pivotColumnInfo).toHaveLength(2);
    });

    it('disables metrics-as-rows when every metric is already a pivot row', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: true,
                rowFieldIds: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
                columnOrder: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.pivotConfig.metricsAsRows).toBe(false);
        expect(result.indexValues).toHaveLength(SQL_PIVOTED_ROWS.length);
        expect(result.dataValues).toEqual([[], [], []]);
        expect(result.indexValues[0]).toEqual([
            {
                type: 'value',
                fieldId: 'orders_order_date_year',
                value: SQL_PIVOTED_ROWS[0].orders_order_date_year.value,
                colSpan: 1,
            },
            {
                type: 'value',
                fieldId: 'payments_total_revenue',
                value: {
                    raw: 493.78,
                    formatted: '493.78',
                },
                colSpan: 1,
            },
        ]);
        expect(result.retrofitData.pivotColumnInfo).toHaveLength(2);
    });

    it('keeps metrics-as-rows enabled while another metric remains', () => {
        const rowMetricId = 'orders_total_order_amount';
        const pivotDetails = {
            ...SQL_PIVOT_DETAILS,
            valuesColumns: SQL_PIVOT_DETAILS.valuesColumns.flatMap(
                (column, columnIndex) => [
                    column,
                    {
                        ...column,
                        referenceField: rowMetricId,
                        pivotColumnName: `${rowMetricId}_${columnIndex}`,
                    },
                ],
            ),
        };
        const rows = SQL_PIVOTED_ROWS.map((row) => ({
            ...row,
            ...Object.fromEntries(
                SQL_PIVOT_DETAILS.valuesColumns.map((_, columnIndex) => [
                    `${rowMetricId}_${columnIndex}`,
                    {
                        value: {
                            raw: 1000 + columnIndex,
                            formatted: String(1000 + columnIndex),
                        },
                    },
                ]),
            ),
        }));

        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: true,
                rowFieldIds: ['orders_order_date_year', rowMetricId],
                columnOrder: [
                    'orders_order_date_year',
                    rowMetricId,
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.pivotConfig.metricsAsRows).toBe(true);
        expect(result.indexValues).toHaveLength(rows.length);
        expect(result.indexValues[0]).toEqual([
            {
                type: 'value',
                fieldId: 'orders_order_date_year',
                value: SQL_PIVOTED_ROWS[0].orders_order_date_year.value,
                colSpan: 1,
            },
            {
                type: 'value',
                fieldId: rowMetricId,
                value: { raw: 1000, formatted: '1000' },
                colSpan: 1,
            },
            {
                type: 'label',
                fieldId: 'payments_total_revenue',
            },
        ]);
        expect(result.dataValues[0]).toEqual(
            SQL_PIVOT_DETAILS.valuesColumns.map(
                ({ pivotColumnName }) =>
                    SQL_PIVOTED_ROWS[0][pivotColumnName].value,
            ),
        );
    });

    it('should convert SQL-pivoted rows to PivotData format', () => {

        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });
        expect(result).toStrictEqual(EXPECTED_PIVOT_DATA);
    });

    it('should convert SQL-pivoted rows with totals to PivotData format', () => {

        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: true,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            warehouseRowTotals: buildWarehouseRowTotalsFromExpected(
                EXPECTED_PIVOT_DATA_WITH_TOTALS,
            ),
            warehouseColumnTotals: buildWarehouseColumnTotalsFromExpected(
                EXPECTED_PIVOT_DATA_WITH_TOTALS,
            ),
        });
        expect(result).toStrictEqual(EXPECTED_PIVOT_DATA_WITH_TOTALS);
    });

    it('uses warehouse row totals instead of the client-side sum when provided', () => {
        const warehouseRowTotals = {
            [buildPivotRowTotalKey([
                ['orders_order_date_year', '2025-01-01T00:00:00Z'],
            ])]: { payments_total_revenue: 999 },
            [buildPivotRowTotalKey([
                ['orders_order_date_year', '2024-01-01T00:00:00Z'],
            ])]: { payments_total_revenue: 888 },
            [buildPivotRowTotalKey([
                ['orders_order_date_year', '2023-01-01T00:00:00Z'],
            ])]: { payments_total_revenue: 777 },
        };

        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            warehouseRowTotals,
        });


        expect(result.rowTotals).toStrictEqual([[999], [888], [777]]);

        expect(
            result.rowTotalFields?.[result.rowTotalFields.length - 1],
        ).toEqual([{ fieldId: 'payments_total_revenue' }]);
    });

    it('leaves the row total null (no client-side fallback) when a warehouse value is missing', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,

            warehouseRowTotals: {
                [buildPivotRowTotalKey([
                    ['orders_order_date_year', '2025-01-01T00:00:00Z'],
                ])]: { payments_total_revenue: 999 },
            },
        });

        expect(result.rowTotals).toStrictEqual([[999], [null], [null]]);
    });

    it('leaves all row totals null when no warehouse totals are provided', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });


        expect(result.rowTotals).toStrictEqual([[null], [null], [null]]);
        expect(
            result.rowTotalFields?.[result.rowTotalFields.length - 1],
        ).toEqual([{ fieldId: 'payments_total_revenue' }]);
    });

    it('matches warehouse totals keyed by the `<metric>_any` column and `.000Z` dates (real wire shape)', () => {



        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            warehouseRowTotals: {
                [buildPivotRowTotalKey([
                    ['orders_order_date_year', '2025-01-01T00:00:00.000Z'],
                ])]: { payments_total_revenue_any: 999 },
                [buildPivotRowTotalKey([
                    ['orders_order_date_year', '2024-01-01T00:00:00.000Z'],
                ])]: { payments_total_revenue_any: 888 },
                [buildPivotRowTotalKey([
                    ['orders_order_date_year', '2023-01-01T00:00:00.000Z'],
                ])]: { payments_total_revenue_any: 777 },
            },
        });

        expect(result.rowTotals).toStrictEqual([[999], [888], [777]]);
    });

    it('should convert SQL-pivoted rows with metricsAsRows: true to PivotData format', () => {

        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: true,
                metricsAsRows: true,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => {
                if (fieldId === 'payments_total_revenue') {
                    return 'Payments Total revenue';
                }
                return fieldId;
            },
            groupedSubtotals: undefined,
            warehouseRowTotals: buildWarehouseRowTotalsFromExpected(
                EXPECTED_PIVOT_DATA_METRICS_AS_ROWS,
            ),
            warehouseColumnTotals: buildWarehouseColumnTotalsFromExpected(
                EXPECTED_PIVOT_DATA_METRICS_AS_ROWS,
            ),
        });

        expect(result).toStrictEqual(EXPECTED_PIVOT_DATA_METRICS_AS_ROWS);
    });

    it('uses warehouse row totals for metrics-as-rows pivots with no index dimensions', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: [SQL_PIVOTED_ROWS[0]],
            pivotDetails: {
                ...SQL_PIVOT_DETAILS,
                indexColumn: undefined,
            },
            pivotConfig: {
                rowTotals: true,
                columnTotals: false,
                metricsAsRows: true,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            warehouseRowTotals: {
                [buildPivotRowTotalKey([])]: {
                    payments_total_revenue_any: 999,
                },
            },
        });

        expect(result.indexValues).toStrictEqual([
            [{ type: 'label', fieldId: 'payments_total_revenue' }],
        ]);
        expect(result.rowTotals).toStrictEqual([[999]]);
        expect(result.retrofitData.allCombinedData[0]['row-total-0']).toEqual({
            value: {
                raw: 999,
                formatted: '999',
            },
        });
    });

    it('should convert complex SQL-pivoted rows to PivotData format', () => {

        const result = convertSqlPivotedRowsToPivotData({
            rows: COMPLEX_SQL_PIVOTED_ROWS,
            pivotDetails: COMPLEX_SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: true,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'orders_is_completed',
                    'orders_promo_code',
                    'payments_total_revenue',
                    'orders_average_order_size',
                    'orders_total_order_amount',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => {
                if (fieldId === 'payments_total_revenue') {
                    return 'Payments Total revenue';
                }
                if (fieldId === 'orders_average_order_size') {
                    return 'Orders Average order size';
                }
                if (fieldId === 'orders_total_order_amount') {
                    return 'Orders Total order amount';
                }
                return fieldId;
            },
            groupedSubtotals: undefined,
            warehouseRowTotals: buildWarehouseRowTotalsFromExpected(
                EXPECTED_COMPLEX_PIVOT_DATA,
            ),
            warehouseColumnTotals: buildWarehouseColumnTotalsFromExpected(
                EXPECTED_COMPLEX_PIVOT_DATA,
            ),
        });

        expect(result).toStrictEqual(EXPECTED_COMPLEX_PIVOT_DATA);
    });

    it('should convert complex SQL-pivoted rows with metric as rows to PivotData format', () => {

        const result = convertSqlPivotedRowsToPivotData({
            rows: COMPLEX_SQL_PIVOTED_ROWS,
            pivotDetails: COMPLEX_SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: true,
                metricsAsRows: true,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'orders_is_completed',
                    'orders_promo_code',
                    'payments_total_revenue',
                    'orders_average_order_size',
                    'orders_total_order_amount',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => {
                if (fieldId === 'payments_total_revenue') {
                    return 'Payments Total revenue';
                }
                if (fieldId === 'orders_average_order_size') {
                    return 'Orders Average order size';
                }
                if (fieldId === 'orders_total_order_amount') {
                    return 'Orders Total order amount';
                }
                return fieldId;
            },
            groupedSubtotals: undefined,
            warehouseRowTotals: buildWarehouseRowTotalsFromExpected(
                EXPECTED_COMPLEX_PIVOT_DATA_WITH_METRICS_AS_ROWS,
            ),
            warehouseColumnTotals: buildWarehouseColumnTotalsFromExpected(
                EXPECTED_COMPLEX_PIVOT_DATA_WITH_METRICS_AS_ROWS,
            ),
        });

        expect(result).toStrictEqual(
            EXPECTED_COMPLEX_PIVOT_DATA_WITH_METRICS_AS_ROWS,
        );




        const totalMetricIds = result.columnTotalFields?.map(
            (row) => row.find((cell) => cell?.fieldId)?.fieldId,
        );
        expect(totalMetricIds).toEqual([
            'payments_total_revenue',
            'orders_average_order_size',
            'orders_total_order_amount',
        ]);
    });

    it.each([false, true])(
        'maps warehouse grand totals for every visible metric when metricsAsRows is %s',
        (metricsAsRows) => {
            const result = convertSqlPivotedRowsToPivotData({
                rows: COMPLEX_SQL_PIVOTED_ROWS,
                pivotDetails: COMPLEX_SQL_PIVOT_DETAILS,
                pivotConfig: {
                    rowTotals: true,
                    columnTotals: true,
                    metricsAsRows,
                    columnOrder: [
                        'payments_payment_method',
                        'orders_order_date_year',
                        'orders_is_completed',
                        'orders_promo_code',
                        'payments_total_revenue',
                        'orders_average_order_size',
                        'orders_total_order_amount',
                    ],
                },
                getField: getFieldMock,
                getFieldLabel: (fieldId) => fieldId,
                groupedSubtotals: undefined,
                warehouseGrandTotals: {
                    payments_total_revenue: 1000,
                    orders_average_order_size_any: 42.5,
                    orders_total_order_amount: 2000,
                },
            });

            expect(result.grandTotals).toEqual([1000, 42.5, 2000]);
        },
    );

    it.each([
        { rowTotals: true, columnTotals: false },
        { rowTotals: false, columnTotals: true },
    ])(
        'does not expose grand totals with only one total axis enabled: $rowTotals/$columnTotals',
        ({ rowTotals, columnTotals }) => {
            const result = convertSqlPivotedRowsToPivotData({
                rows: SQL_PIVOTED_ROWS,
                pivotDetails: SQL_PIVOT_DETAILS,
                pivotConfig: {
                    rowTotals,
                    columnTotals,
                    metricsAsRows: false,
                    columnOrder: [
                        'payments_payment_method',
                        'orders_order_date_year',
                        'payments_total_revenue',
                    ],
                },
                getField: getFieldMock,
                getFieldLabel: (fieldId) => fieldId,
                groupedSubtotals: undefined,
                warehouseGrandTotals: {
                    payments_total_revenue: 999,
                },
            });

            expect(result.grandTotals).toBeUndefined();
        },
    );

    it('leaves column totals null (no client-side fallback) without warehouse values', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: true,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });



        expect(result.columnTotals).toStrictEqual([[null, null, null, null]]);
    });

    it('fills only the column totals present in the warehouse map', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: true,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,

            warehouseColumnTotals: {
                payments_total_revenue_any_bank_transfer: 111,
                payments_total_revenue_any_credit_card: 333,
            },
        });

        expect(result.columnTotals).toStrictEqual([[111, null, 333, null]]);
    });

    it('should limit pivot columns when columnLimit is provided', () => {
        const fullResult = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        const limitedResult = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            columnLimit: 2,
        });


        const limitedColumnCount = limitedResult.headerValues[0]?.length ?? 0;
        expect(limitedColumnCount).toBe(2);


        const fullHeaderValues = fullResult.headerValues[0]?.map(
            (h) => 'value' in h && h.value?.raw,
        );
        const limitedHeaderValues = limitedResult.headerValues[0]?.map(
            (h) => 'value' in h && h.value?.raw,
        );
        expect(limitedHeaderValues).toStrictEqual(
            fullHeaderValues?.slice(0, 2),
        );
    });

    it('should not filter when columnLimit is undefined', () => {
        const result1 = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        const result2 = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            columnLimit: undefined,
        });

        expect(result1).toStrictEqual(result2);
    });

    it('should treat columnLimit of 0 as no limit', () => {
        const fullResult = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        const zeroResult = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            columnLimit: 0,
        });

        expect(zeroResult).toStrictEqual(fullResult);
    });

    it('should keep only the first pivot group when columnLimit is 1', () => {
        const limitedResult = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            columnLimit: 1,
        });

        const limitedColumnCount = limitedResult.headerValues[0]?.length ?? 0;
        expect(limitedColumnCount).toBe(1);
    });

    it('should return all columns when columnLimit exceeds available', () => {
        const fullResult = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        const largeResult = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            columnLimit: 999,
        });

        expect(largeResult).toStrictEqual(fullResult);
    });
});

describe('parameter-aware cell formatting (PROD-437)', () => {








    const PARAMETER_FORMAT = '${ld.parameters.currency=="eur"?"€":"$"}0,0.00';

    const getFieldWithParameterFormat = (
        fieldId: string,
    ): ItemsMap[string] | undefined => {
        const field = getFieldMock(fieldId);
        if (field && fieldId === 'payments_total_revenue') {



            return { ...field, format: PARAMETER_FORMAT } as ItemsMap[string];
        }
        return field;
    };

    it('convertSqlPivotedRowsToPivotData reformats cells and row totals with active parameters', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: SQL_PIVOTED_ROWS,
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: true,
                columnTotals: true,
                metricsAsRows: false,
                columnOrder: [
                    'payments_payment_method',
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldWithParameterFormat,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
            warehouseRowTotals: buildWarehouseRowTotalsFromExpected(
                EXPECTED_PIVOT_DATA_WITH_TOTALS,
            ),
            parameters: { currency: 'eur' },
        });

        const firstCell =
            result.retrofitData.allCombinedData[0]
                ?.payments_payment_method__payments_total_revenue__0;
        expect(firstCell?.value).toEqual({
            raw: 493.78,
            formatted: '€493.78',
        });

        const firstRowTotal =
            result.retrofitData.allCombinedData[0]?.['row-total-0'];
        expect(firstRowTotal?.value).toEqual({
            raw: 1746.77,
            formatted: '€1,746.77',
        });
    });
});

describe('convertSqlPivotedRowsToPivotData metric ordering (#19838 / #19919)', () => {
    it('orders metricsAsRows row labels by columnOrder, not valuesColumns first-occurrence', () => {









        const columnOrder = [
            'payments_payment_method',
            'orders_order_date_year',
            'orders_is_completed',
            'orders_promo_code',
            'orders_total_order_amount',
            'payments_total_revenue',
            'orders_average_order_size',
        ];

        const result = convertSqlPivotedRowsToPivotData({
            rows: COMPLEX_SQL_PIVOTED_ROWS,
            pivotDetails: COMPLEX_SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: true,
                columnOrder,
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });


        const metricRowOrder = result.indexValues
            .map((row) => row[row.length - 1])
            .filter(
                (entry): entry is { type: 'label'; fieldId: string } =>
                    entry.type === 'label',
            )
            .map((entry) => entry.fieldId);

        expect(metricRowOrder).toEqual([
            'orders_total_order_amount',
            'payments_total_revenue',
            'orders_average_order_size',
        ]);
    });
});

describe('passthrough dimensions (PROD-7873)', () => {










    const baseInputRow = {
        orders_order_date_year: {
            value: {
                raw: '2025-01-01T00:00:00Z',
                formatted: '2025',
            },
        },

        orders_status_image_url: {
            value: {
                raw: 'https://placehold.co/60?text=A',
                formatted: 'https://placehold.co/60?text=A',
            },
        },
        payments_total_revenue_any_bank_transfer: {
            value: { raw: 100, formatted: '100' },
        },
    };

    it('declared and inferred paths produce identical pivotColumnInfo + allCombinedData', () => {
        const sharedArgs = {
            rows: [baseInputRow],
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId: string) => fieldId,
            groupedSubtotals: undefined,
        };


        const declared = convertSqlPivotedRowsToPivotData({
            ...sharedArgs,
            pivotDetails: {
                ...SQL_PIVOT_DETAILS,
                passthroughDimensions: [
                    { reference: 'orders_status_image_url' },
                ],
            },
        });




        const inferred = convertSqlPivotedRowsToPivotData({
            ...sharedArgs,
            pivotDetails: {
                ...SQL_PIVOT_DETAILS,

            },
            pivotConfig: {
                ...sharedArgs.pivotConfig,
                hiddenDimensionFieldIds: ['orders_status_image_url'],
            },
        });

        expect(declared.retrofitData.pivotColumnInfo).toEqual(
            inferred.retrofitData.pivotColumnInfo,
        );
        expect(declared.retrofitData.allCombinedData).toEqual(
            inferred.retrofitData.allCombinedData,
        );


        const passthroughEntries = declared.retrofitData.pivotColumnInfo.filter(
            (c) => c.columnType === 'passthrough',
        );
        expect(passthroughEntries).toEqual([
            {
                fieldId: 'orders_status_image_url',
                baseId: 'orders_status_image_url',
                underlyingId: undefined,
                columnType: 'passthrough',
            },
        ]);
    });

    it('inferred path exposes a hidden index dimension to row templates', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows: [baseInputRow],
            pivotDetails: SQL_PIVOT_DETAILS,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'orders_order_date_year',
                    'payments_total_revenue',
                ],
                hiddenDimensionFieldIds: ['orders_order_date_year'],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId: string) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.retrofitData.pivotColumnInfo).toContainEqual({
            fieldId: 'orders_order_date_year',
            baseId: 'orders_order_date_year',
            underlyingId: undefined,
            columnType: 'passthrough',
        });
        expect(result.retrofitData.allCombinedData[0]).toMatchObject({
            orders_order_date_year: baseInputRow.orders_order_date_year,
        });
    });







    it('metricsAsRows: each metric row carries the passthrough value of its originating input row', () => {








        const rows: ResultRow[] = [
            {
                orders_order_date_year: {
                    value: {
                        raw: '2025-01-01T00:00:00Z',
                        formatted: '2025',
                    },
                },
                orders_status_image_url: {
                    value: {
                        raw: 'https://placehold.co/60?text=A',
                        formatted: 'https://placehold.co/60?text=A',
                    },
                },
                payments_total_revenue_any_bank_transfer: {
                    value: { raw: 100, formatted: '100' },
                },
                orders_total_order_amount_any_bank_transfer: {
                    value: { raw: 200, formatted: '200' },
                },
            },
            {
                orders_order_date_year: {
                    value: {
                        raw: '2024-01-01T00:00:00Z',
                        formatted: '2024',
                    },
                },
                orders_status_image_url: {
                    value: {
                        raw: 'https://placehold.co/60?text=B',
                        formatted: 'https://placehold.co/60?text=B',
                    },
                },
                payments_total_revenue_any_bank_transfer: {
                    value: { raw: 50, formatted: '50' },
                },
                orders_total_order_amount_any_bank_transfer: {
                    value: { raw: 75, formatted: '75' },
                },
            },
        ];

        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails: {
                totalColumnCount: 1,
                valuesColumns: [
                    {
                        aggregation: VizAggregationOptions.ANY,
                        pivotValues: [
                            {
                                value: 'bank_transfer',
                                referenceField: 'payments_payment_method',
                            },
                        ],
                        referenceField: 'payments_total_revenue',
                        pivotColumnName:
                            'payments_total_revenue_any_bank_transfer',
                    },
                    {
                        aggregation: VizAggregationOptions.ANY,
                        pivotValues: [
                            {
                                value: 'bank_transfer',
                                referenceField: 'payments_payment_method',
                            },
                        ],
                        referenceField: 'orders_total_order_amount',
                        pivotColumnName:
                            'orders_total_order_amount_any_bank_transfer',
                    },
                ],
                indexColumn: [
                    {
                        type: VizIndexType.TIME,
                        reference: 'orders_order_date_year',
                    },
                ],
                groupByColumns: [{ reference: 'payments_payment_method' }],
                passthroughDimensions: [
                    { reference: 'orders_status_image_url' },
                ],
                sortBy: [
                    {
                        direction: SortByDirection.DESC,
                        reference: 'orders_order_date_year',
                    },
                ],
                originalColumns: {},
            },
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: true,
                columnOrder: [
                    'orders_order_date_year',
                    'payments_payment_method',
                    'payments_total_revenue',
                    'orders_total_order_amount',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });


        expect(result.retrofitData.allCombinedData).toHaveLength(4);




        const imageUrls = result.retrofitData.allCombinedData.map(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (r) => (r.orders_status_image_url as any)?.value?.raw,
        );
        expect(imageUrls).toEqual([
            'https://placehold.co/60?text=A',
            'https://placehold.co/60?text=A',
            'https://placehold.co/60?text=B',
            'https://placehold.co/60?text=B',
        ]);



        const passthroughEntries = result.retrofitData.pivotColumnInfo.filter(
            (c) => c.columnType === 'passthrough',
        );
        expect(passthroughEntries).toEqual([
            {
                fieldId: 'orders_status_image_url',
                baseId: 'orders_status_image_url',
                underlyingId: undefined,
                columnType: 'passthrough',
            },
        ]);
    });
});

describe('hidden-metric conditional-formatting side-channel (PROD-2372)', () => {




    const rows: ResultRow[] = [
        {
            orders_order_date_year: {
                value: { raw: '2025-01-01T00:00:00Z', formatted: '2025' },
            },
            payments_total_revenue_any_bank_transfer: {
                value: { raw: 100, formatted: '100' },
            },
            orders_total_order_amount_any_bank_transfer: {
                value: { raw: 200, formatted: '200' },
            },
        },
        {
            orders_order_date_year: {
                value: { raw: '2024-01-01T00:00:00Z', formatted: '2024' },
            },
            payments_total_revenue_any_bank_transfer: {
                value: { raw: 50, formatted: '50' },
            },
            orders_total_order_amount_any_bank_transfer: {
                value: { raw: 75, formatted: '75' },
            },
        },
    ];

    const pivotDetails = {
        totalColumnCount: 1,
        valuesColumns: [
            {
                aggregation: VizAggregationOptions.ANY,
                pivotValues: [
                    {
                        value: 'bank_transfer',
                        referenceField: 'payments_payment_method',
                    },
                ],
                referenceField: 'payments_total_revenue',
                pivotColumnName: 'payments_total_revenue_any_bank_transfer',
            },
            {
                aggregation: VizAggregationOptions.ANY,
                pivotValues: [
                    {
                        value: 'bank_transfer',
                        referenceField: 'payments_payment_method',
                    },
                ],
                referenceField: 'orders_total_order_amount',
                pivotColumnName: 'orders_total_order_amount_any_bank_transfer',
            },
        ],
        indexColumn: [
            {
                type: VizIndexType.TIME,
                reference: 'orders_order_date_year',
            },
        ],
        groupByColumns: [{ reference: 'payments_payment_method' }],
        sortBy: [
            {
                direction: SortByDirection.DESC,
                reference: 'orders_order_date_year',
            },
        ],
        originalColumns: {},
    };

    it('stashes the hidden metric value keyed by index + header dims, without changing the visible output shape', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'orders_order_date_year',
                    'payments_payment_method',
                    'payments_total_revenue',
                    'orders_total_order_amount',
                ],
                hiddenMetricFieldIds: ['orders_total_order_amount'],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });



        expect(result.dataColumnCount).toBe(1);
        result.dataValues.forEach((row) => {
            expect(row).toHaveLength(1);
        });

        expect(result.hiddenContextValues).toBeDefined();

        const key2025 = getPivotRowContextKey({
            orders_order_date_year: '2025-01-01T00:00:00Z',
            payments_payment_method: 'bank_transfer',
        });
        expect(result.hiddenContextValues![key2025]).toEqual({
            orders_total_order_amount: { raw: 200, formatted: '200' },
        });

        const key2024 = getPivotRowContextKey({
            orders_order_date_year: '2024-01-01T00:00:00Z',
            payments_payment_method: 'bank_transfer',
        });
        expect(result.hiddenContextValues![key2024]).toEqual({
            orders_total_order_amount: { raw: 75, formatted: '75' },
        });
    });

    it('omits hiddenContextValues entirely when no metric is hidden', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig: {
                rowTotals: false,
                columnTotals: false,
                metricsAsRows: false,
                columnOrder: [
                    'orders_order_date_year',
                    'payments_payment_method',
                    'payments_total_revenue',
                    'orders_total_order_amount',
                ],
            },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.hiddenContextValues).toBeUndefined();
    });
});

describe('hidden row-index dim drill-down side-channel (PROD-7841)', () => {




    const rows: ResultRow[] = [
        {
            orders_order_date_year: {
                value: { raw: '2025-01-01T00:00:00Z', formatted: '2025' },
            },
            orders_shipping_cost_tier: {
                value: { raw: 'high', formatted: 'High ($20-$30)' },
            },
            orders_total_order_amount_any_bank_transfer: {
                value: { raw: 200, formatted: '200' },
            },
        },
        {
            orders_order_date_year: {
                value: { raw: '2024-01-01T00:00:00Z', formatted: '2024' },
            },
            orders_shipping_cost_tier: {
                value: { raw: 'low', formatted: 'Low (<$10)' },
            },
            orders_total_order_amount_any_bank_transfer: {
                value: { raw: 75, formatted: '75' },
            },
        },
    ];

    const pivotDetails = {
        totalColumnCount: 1,
        valuesColumns: [
            {
                aggregation: VizAggregationOptions.ANY,
                pivotValues: [
                    {
                        value: 'bank_transfer',
                        referenceField: 'payments_payment_method',
                    },
                ],
                referenceField: 'orders_total_order_amount',
                pivotColumnName: 'orders_total_order_amount_any_bank_transfer',
            },
        ],
        indexColumn: [
            { type: VizIndexType.TIME, reference: 'orders_order_date_year' },
            {
                type: VizIndexType.CATEGORY,
                reference: 'orders_shipping_cost_tier',
            },
        ],
        groupByColumns: [{ reference: 'payments_payment_method' }],
        sortBy: [
            {
                direction: SortByDirection.DESC,
                reference: 'orders_order_date_year',
            },
        ],
        originalColumns: {},
    };

    const pivotConfig = {
        rowTotals: false,
        columnTotals: false,
        metricsAsRows: false,
        columnOrder: [
            'orders_order_date_year',
            'orders_shipping_cost_tier',
            'payments_payment_method',
            'orders_total_order_amount',
        ],
        hiddenDimensionFieldIds: ['orders_shipping_cost_tier'],
    };

    it('stashes hidden index dim values on hiddenIndexValues, aligned by row, and excludes them from indexValues', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig,
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });



        result.indexValues.forEach((indexRow) => {
            expect(indexRow.map((cell) => cell.fieldId)).not.toContain(
                'orders_shipping_cost_tier',
            );
        });
        expect(result.indexValues[0]).toEqual([
            {
                type: 'value',
                fieldId: 'orders_order_date_year',
                value: { raw: '2025-01-01T00:00:00Z', formatted: '2025' },
                colSpan: 1,
            },
        ]);



        expect(result.hiddenIndexValues).toEqual([
            [
                {
                    type: 'value',
                    fieldId: 'orders_shipping_cost_tier',
                    value: { raw: 'high', formatted: 'High ($20-$30)' },
                    colSpan: 1,
                },
            ],
            [
                {
                    type: 'value',
                    fieldId: 'orders_shipping_cost_tier',
                    value: { raw: 'low', formatted: 'Low (<$10)' },
                    colSpan: 1,
                },
            ],
        ]);
    });

    it('omits hiddenIndexValues entirely when no index dim is hidden', () => {
        const result = convertSqlPivotedRowsToPivotData({
            rows,
            pivotDetails,
            pivotConfig: { ...pivotConfig, hiddenDimensionFieldIds: [] },
            getField: getFieldMock,
            getFieldLabel: (fieldId) => fieldId,
            groupedSubtotals: undefined,
        });

        expect(result.hiddenIndexValues).toBeUndefined();
    });
});
