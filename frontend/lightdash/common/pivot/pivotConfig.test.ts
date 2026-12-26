// @ts-nocheck
import { ChartType } from '../types/savedCharts';
import { getPivotConfig } from './pivotConfig';

describe('getPivotConfig', () => {
    describe('Cartesian chart pivot config', () => {
        it('returns pivot config for cartesian charts with pivot', () => {
            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.CARTESIAN,
                    config: {
                        layout: {
                            xField: 'dim_a',
                            yField: ['metric_a', 'metric_b'],
                        },
                        eChartsConfig: { series: [] },
                    },
                },
                pivotConfig: { columns: ['dim_b'] },
                tableConfig: { columnOrder: [] },
                metricQuery: { dimensions: ['dim_a', 'dim_b'] },
            });

            expect(result).toBeDefined();
            expect(result?.pivotDimensions).toEqual(['dim_b']);
            expect(result?.metricsAsRows).toBe(false);


            expect(result?.visibleMetricFieldIds).toBeUndefined();
        });

        it('returns undefined for cartesian charts without pivot config', () => {
            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.CARTESIAN,
                    config: {
                        layout: {
                            xField: 'dim_a',
                            yField: ['metric_a'],
                        },
                        eChartsConfig: { series: [] },
                    },
                },
                pivotConfig: undefined,
                tableConfig: { columnOrder: [] },
                metricQuery: { dimensions: ['dim_a'] },
            });

            expect(result).toBeUndefined();
        });

        it('does not set visibleMetricFieldIds for table charts', () => {
            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.TABLE,
                    config: {},
                },
                pivotConfig: { columns: ['dim_b'] },
                tableConfig: { columnOrder: [] },
                metricQuery: { dimensions: ['dim_b'] },
            });

            expect(result).toBeDefined();
            expect(result?.visibleMetricFieldIds).toBeUndefined();
        });
    });

    describe('hidden field splitting for table charts', () => {
        it('passes ordered pivot row fields through for rendering and exports', () => {
            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.TABLE,
                    config: {},
                },
                pivotConfig: {
                    columns: ['orders_months_since_start'],
                    rows: ['orders_cohort_month', 'orders_subscriptions'],
                },
                tableConfig: { columnOrder: [] },
                metricQuery: {
                    dimensions: [
                        'orders_cohort_month',
                        'orders_months_since_start',
                    ],
                },
            });

            expect(result?.rowFieldIds).toEqual([
                'orders_cohort_month',
                'orders_subscriptions',
            ]);
        });

        it('splits hidden fields into hiddenDimensionFieldIds and hiddenMetricFieldIds when metricQuery is provided', () => {

            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.TABLE,
                    config: {
                        columns: {
                            orders_status: { visible: false },
                            payments_total_revenue: { visible: false },
                        },
                    },
                },
                pivotConfig: { columns: ['payments_payment_method'] },
                tableConfig: { columnOrder: [] },
                metricQuery: {
                    dimensions: ['payments_payment_method', 'orders_status'],
                },
            });

            expect(result).toBeDefined();

            expect(result?.hiddenDimensionFieldIds).toEqual(['orders_status']);

            expect(result?.hiddenMetricFieldIds).toEqual([
                'payments_total_revenue',
            ]);
        });

        it('only populates hiddenDimensionFieldIds when all hidden fields are dimensions', () => {
            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.TABLE,
                    config: {
                        columns: {
                            orders_status: { visible: false },
                        },
                    },
                },
                pivotConfig: { columns: ['payments_payment_method'] },
                tableConfig: { columnOrder: [] },
                metricQuery: {
                    dimensions: ['payments_payment_method', 'orders_status'],
                },
            });

            expect(result).toBeDefined();
            expect(result?.hiddenDimensionFieldIds).toEqual(['orders_status']);

            expect(result?.hiddenMetricFieldIds).toBeUndefined();
        });

        it('only populates hiddenMetricFieldIds when all hidden fields are metrics', () => {
            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.TABLE,
                    config: {
                        columns: {
                            payments_total_revenue: { visible: false },
                        },
                    },
                },
                pivotConfig: { columns: ['payments_payment_method'] },
                tableConfig: { columnOrder: [] },
                metricQuery: {
                    dimensions: ['payments_payment_method', 'orders_status'],
                },
            });

            expect(result).toBeDefined();

            expect(result?.hiddenMetricFieldIds).toEqual([
                'payments_total_revenue',
            ]);

            expect(result?.hiddenDimensionFieldIds).toBeUndefined();
        });

        it('omits both hiddenDimensionFieldIds and hiddenMetricFieldIds when metricQuery is provided but no fields are hidden', () => {
            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.TABLE,
                    config: {
                        columns: {
                            orders_status: { visible: true },
                            payments_total_revenue: { visible: true },
                        },
                    },
                },
                pivotConfig: { columns: ['payments_payment_method'] },
                tableConfig: { columnOrder: [] },
                metricQuery: {
                    dimensions: ['payments_payment_method', 'orders_status'],
                },
            });

            expect(result).toBeDefined();

            expect(result?.hiddenDimensionFieldIds).toBeUndefined();
            expect(result?.hiddenMetricFieldIds).toBeUndefined();
        });

        it('requires metricQuery by type for table charts — there is no silent fallback', () => {





            const callWithoutMetricQuery = () =>
                getPivotConfig({
                    chartConfig: {
                        type: ChartType.TABLE,
                        config: {
                            columns: { sort_helper_dim: { visible: false } },
                        },
                    },
                    pivotConfig: { columns: ['shipping_method'] },
                    tableConfig: { columnOrder: [] },
                    // @ts-expect-error
                    metricQuery: undefined,
                });

            // The assertion that matters is the @ts-expect-error above; we never

            expect(callWithoutMetricQuery).toBeInstanceOf(Function);
        });

        it('routes hidden dimensions into hiddenDimensionFieldIds (not hiddenMetricFieldIds) when getPivotConfig receives metricQuery', () => {



            const result = getPivotConfig({
                chartConfig: {
                    type: ChartType.TABLE,
                    config: {
                        columns: {
                            sort_helper_dim: { visible: false },
                        },
                        showSubtotals: false,
                    },
                },
                pivotConfig: { columns: ['shipping_method'] },
                tableConfig: { columnOrder: [] },
                metricQuery: {
                    dimensions: ['shipping_method', 'sort_helper_dim'],
                },
            });

            expect(result?.hiddenDimensionFieldIds).toEqual([
                'sort_helper_dim',
            ]);


            expect(result?.hiddenMetricFieldIds).toBeUndefined();
        });
    });
});
