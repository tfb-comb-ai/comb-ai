// @ts-nocheck
import intersectionBy from 'lodash/intersectionBy';
import { getFirstIndexColumns } from '../pivot/utils';
import { type AnyType } from '../types/any';
import {
    capitalize,
    CustomFormatType,
    DimensionType,
    Format,
    friendlyName,
} from '../types/field';
import { type Organization } from '../types/organization';
import { type RawResultRow } from '../types/results';
import {
    CartesianSeriesType,
    ChartKind,
    ECHARTS_DEFAULT_COLORS,
} from '../types/savedCharts';
import { type SqlRunnerQuery } from '../types/sqlRunner';
import {
    applyCustomFormat,
    formatDateWithPattern,
    formatNumberValue,
    getCustomFormatFromLegacy,
} from '../utils/formatting';
import { assignSeriesZByOrder } from './helpers/seriesZOrder';
import {
    getAxisLabelStyle,
    getAxisLineStyle,
    getAxisPointerStyle,
    getAxisTickStyle,
    getAxisTitleStyle,
} from './helpers/styles/axisStyles';
import {
    applyRoundedCornersToSqlRunnerStackData,
    calculateDynamicBorderRadius,
    getBarBorderRadius,
    getBarStyle,
} from './helpers/styles/barChartStyles';
import {
    getBarChartGridStyle,
    getLineChartGridStyle,
} from './helpers/styles/gridStyles';
import { getLegendStyle } from './helpers/styles/legendStyles';
import { getTooltipStyle } from './helpers/styles/tooltipStyles';
import { getValueLabelStyle } from './helpers/styles/valueLabelStyles';
import {
    buildSqlRunnerCartesianTooltipFormatter,
    createStack100TooltipFormatter,
    transformToPercentageStacking,
} from './helpers/tooltipFormatter';
import {
    SortByDirection,
    StackType,
    VizAggregationOptions,
    VizIndexType,
    type AxisSide,
    type PivotChartData,
    type PivotChartLayout,
    type PivotValuesColumn,
    type SqlRunnerEChartsSeries,
    type VizCartesianChartConfig,
    type VizCartesianChartOptions,
    type VizConfigErrors,
} from './types';
import { type IResultsRunner } from './types/IResultsRunner';



const defaultFieldConfig: PivotChartLayout = {
    x: {
        reference: 'x',
        type: VizIndexType.CATEGORY,
    },
    y: [
        {
            reference: 'y',
            aggregation: VizAggregationOptions.SUM,
        },
    ],
    groupBy: [],
};

type CartesianChartKind = Extract<
    ChartKind,
    ChartKind.LINE | ChartKind.VERTICAL_BAR
>;

export enum ValueLabelPositionOptions {
    HIDDEN = 'hidden',
    TOP = 'top',
    BOTTOM = 'bottom',
    LEFT = 'left',
    RIGHT = 'right',
    INSIDE = 'inside',
}

export class CartesianChartDataModel {
    private readonly resultsRunner: IResultsRunner;

    private readonly fieldConfig: PivotChartLayout;

    private readonly type: CartesianChartKind;

    private pivotedChartData: PivotChartData | undefined;

    constructor(args: {
        resultsRunner: IResultsRunner;
        fieldConfig?: PivotChartLayout;
        type?: CartesianChartKind;
    }) {
        this.resultsRunner = args.resultsRunner;
        this.fieldConfig = args.fieldConfig ?? defaultFieldConfig;
        this.type = args.type ?? ChartKind.VERTICAL_BAR;
    }


    static getTooltipFormatter(format: Format | undefined) {
        if (format === Format.PERCENT) {
            return (value: number) =>
                applyCustomFormat(value, {
                    type: CustomFormatType.PERCENT,
                });
        }
        if (format === Format.SI) {
            return (value: number) =>
                applyCustomFormat(value, getCustomFormatFromLegacy({ format }));
        }
        return undefined;
    }



    static getValueFormatter(
        format: Format | undefined,
        isStack100: boolean = false,
    ) {


        if (isStack100) {
            return (params: AnyType) => {
                const value =
                    params.value[params.dimensionNames[params.encode.y[0]]];
                return typeof value === 'number'
                    ? `${formatNumberValue(value, {
                          type: CustomFormatType.NUMBER,
                          round: 1,
                      })}%`
                    : `${value}%`;
            };
        }

        if (format === Format.PERCENT) {

            return (params: AnyType) => {
                const value =
                    params.value[params.dimensionNames[params.encode.y[0]]];

                return applyCustomFormat(value, {
                    type: CustomFormatType.PERCENT,
                });
            };
        }
        if (format === Format.SI) {
            return (params: AnyType) => {
                const value =
                    params.value[params.dimensionNames[params.encode.y[0]]];

                return applyCustomFormat(
                    value,
                    getCustomFormatFromLegacy({ format }),
                );
            };
        }
        return undefined;
    }

    mergeConfig(
        chartKind: CartesianChartKind,
        existingConfig: VizCartesianChartConfig | undefined,
    ): VizCartesianChartConfig {
        const newDefaultLayout = this.getDefaultLayout();

        const someFieldsMatch =
            existingConfig?.fieldConfig?.x?.reference ===
                newDefaultLayout?.x?.reference ||
            intersectionBy(
                existingConfig?.fieldConfig?.y || [],
                newDefaultLayout?.y || [],
                'reference',
            ).length > 0;

        let mergedLayout: PivotChartLayout | undefined =
            existingConfig?.fieldConfig;

        if (!existingConfig?.fieldConfig || !someFieldsMatch) {
            mergedLayout = newDefaultLayout;
        }
        return {
            metadata: {
                version: 1,
            },
            type: chartKind,
            fieldConfig: mergedLayout ?? existingConfig?.fieldConfig,
            display: existingConfig?.display ?? {},
        };
    }

    getChartOptions(): VizCartesianChartOptions {
        return {
            indexLayoutOptions: this.resultsRunner.getPivotQueryDimensions(),
            valuesLayoutOptions: {
                preAggregated: this.resultsRunner.getPivotQueryMetrics(),
                customAggregations:
                    this.resultsRunner.getPivotQueryCustomMetrics(),
            },
            pivotLayoutOptions: this.resultsRunner.getPivotQueryDimensions(),
        };
    }

    getDefaultLayout(): PivotChartLayout | undefined {
        const dimensions = this.resultsRunner.getPivotQueryDimensions();
        const metrics = this.resultsRunner.getPivotQueryMetrics();


        const categoricalColumns = [...dimensions, ...metrics].filter(
            (column) =>
                'dimensionType' in column &&
                column.dimensionType === DimensionType.STRING,
        );
        const booleanColumns = [...dimensions, ...metrics].filter(
            (column) =>
                'dimensionType' in column &&
                column.dimensionType === DimensionType.BOOLEAN,
        );
        const dateColumns = [...dimensions, ...metrics].filter(
            (column) =>
                'dimensionType' in column &&
                [DimensionType.DATE, DimensionType.TIMESTAMP].includes(
                    column.dimensionType,
                ),
        );
        const numericColumns = [...dimensions, ...metrics].filter(
            (column) =>
                'dimensionType' in column &&
                column.dimensionType === DimensionType.NUMBER,
        );

        const xColumn =
            dateColumns[0] ||
            categoricalColumns[0] ||
            booleanColumns[0] ||
            numericColumns[0] ||
            dimensions[0];

        if (xColumn === undefined) {
            return undefined;
        }
        const x = {
            reference: xColumn.reference,
            type:
                'axisType' in xColumn
                    ? xColumn.axisType
                    : VizIndexType.CATEGORY,
        };

        const yColumn =
            metrics[0] ||
            numericColumns.filter(
                (column) => column.reference !== x.reference,
            )[0] ||
            booleanColumns.filter(
                (column) => column.reference !== x.reference,
            )[0] ||
            categoricalColumns.filter(
                (column) => column.reference !== x.reference,
            )[0];

        if (yColumn === undefined) {
            return undefined;
        }

        const y = [
            {
                reference: yColumn.reference,
                aggregation:
                    'dimensionType' in yColumn &&
                    yColumn.dimensionType === DimensionType.NUMBER
                        ? VizAggregationOptions.SUM
                        : VizAggregationOptions.COUNT,
            },
        ];

        const sortBy = [
            { reference: x.reference, direction: SortByDirection.ASC },
        ];

        return {
            x,
            y,
            groupBy: [],
            sortBy,
        };
    }

    getConfigErrors(fieldConfig?: PivotChartLayout) {
        if (!fieldConfig) {
            return undefined;
        }
        const { indexLayoutOptions, valuesLayoutOptions, pivotLayoutOptions } =
            this.getChartOptions();

        const indexFieldError = Boolean(
            fieldConfig?.x?.reference &&
            indexLayoutOptions.find(
                (x) => x.reference === fieldConfig?.x?.reference,
            ) === undefined,
        );

        const metricFieldError = Boolean(
            fieldConfig?.y?.some(
                (yField) =>
                    yField.reference &&
                    valuesLayoutOptions.preAggregated.find(
                        (y) => y.reference === yField.reference,
                    ) === undefined &&
                    valuesLayoutOptions.customAggregations.find(
                        (y) => y.reference === yField.reference,
                    ) === undefined,
            ),
        );

        const customMetricFieldError = Boolean(
            fieldConfig?.y?.some(
                (yField) =>
                    yField.reference &&
                    valuesLayoutOptions.customAggregations.find(
                        (y) => y.reference === yField.reference,
                    ) === undefined,
            ),
        );
        const groupByFieldError = Boolean(
            fieldConfig?.groupBy?.some(
                (groupByField) =>
                    groupByField.reference &&
                    pivotLayoutOptions.find(
                        (x) => x.reference === groupByField.reference,
                    ) === undefined,
            ),
        );

        if (
            !indexFieldError &&
            !metricFieldError &&
            !customMetricFieldError &&
            !groupByFieldError
        ) {
            return undefined;
        }

        return {
            ...(indexFieldError &&
                fieldConfig?.x?.reference && {
                    indexFieldError: {
                        reference: fieldConfig.x.reference,
                    },
                }),


            ...(metricFieldError &&
                fieldConfig?.y?.map((y) => y.reference) && {
                    metricFieldError: {
                        references: fieldConfig?.y.reduce<
                            NonNullable<
                                VizConfigErrors['metricFieldError']
                            >['references']
                        >((acc, y) => {
                            const valuesLayoutOption =
                                valuesLayoutOptions.preAggregated.find(
                                    (v) => v.reference === y.reference,
                                );
                            if (!valuesLayoutOption) {
                                acc.push(y.reference);
                            }
                            return acc;
                        }, []),
                    },
                }),
            ...(customMetricFieldError &&
                fieldConfig?.y?.map((y) => y.reference) && {
                    customMetricFieldError: {
                        references: fieldConfig?.y.reduce<
                            NonNullable<
                                VizConfigErrors['customMetricFieldError']
                            >['references']
                        >((acc, y) => {
                            const valuesLayoutOption =
                                valuesLayoutOptions.customAggregations.find(
                                    (v) => v.reference === y.reference,
                                );
                            if (!valuesLayoutOption) {
                                acc.push(y.reference);
                            }
                            return acc;
                        }, []),
                    },
                }),
            ...(groupByFieldError &&
                fieldConfig?.groupBy?.map((gb) => gb.reference) && {
                    groupByFieldError: {
                        references: fieldConfig.groupBy.map(
                            (gb) => gb.reference,
                        ),
                    },
                }),
        };
    }

    static getOrderedSeries(
        series: PivotValuesColumn[],
        seriesOrder: string[] | undefined,
    ): PivotValuesColumn[] {
        if (!seriesOrder?.length) return series;
        const positions = new Map(
            seriesOrder.map((reference, index) => [reference, index]),
        );
        return [...series].sort(
            (a, b) =>
                (positions.get(a.pivotColumnName) ?? seriesOrder.length) -
                (positions.get(b.pivotColumnName) ?? seriesOrder.length),
        );
    }

    static getDefaultColor(index: number, orgColors?: string[]) {
        const colorPalette = orgColors || ECHARTS_DEFAULT_COLORS;

        const color =
            colorPalette[
                index % colorPalette.length
            ];
        return color;
    }

    async getTransformedData(query?: SqlRunnerQuery) {
        if (!query) {
            return undefined;
        }

        return this.resultsRunner.getPivotedVisualizationData(query);
    }


    async getPivotedChartData({
        sortBy,
        filters,
        limit,
        sql,
    }: Pick<SqlRunnerQuery, 'sortBy' | 'filters' | 'limit' | 'sql'>): Promise<
        PivotChartData | undefined
    > {
        const allDimensionNames = new Set(
            this.resultsRunner
                .getPivotQueryDimensions()
                .map((d) => d.reference),
        );
        const allSelectedDimensions = [
            this.fieldConfig?.x?.reference,
            ...(this.fieldConfig?.groupBy?.map(
                (groupBy) => groupBy.reference,
            ) ?? []),
        ];
        const [timeDimensions, dimensions] = this.resultsRunner
            .getPivotQueryDimensions()
            .reduce<
                [
                    { name: string }[],
                    {
                        name: string;
                    }[],
                ]
            >(
                (acc, dimension) => {
                    if (allSelectedDimensions.includes(dimension.reference)) {
                        if (
                            dimension.dimensionType === DimensionType.DATE ||
                            dimension.dimensionType === DimensionType.TIMESTAMP
                        ) {
                            acc[0].push({ name: dimension.reference });
                        } else {
                            acc[1].push({ name: dimension.reference });
                        }
                    }
                    return acc;
                },
                [[], []],
            );
        const { customMetrics, metrics } = this.fieldConfig?.y?.reduce<{
            customMetrics: Required<SqlRunnerQuery>['customMetrics'];
            metrics: SqlRunnerQuery['metrics'];
        }>(
            (acc, field) => {
                if (allDimensionNames.has(field.reference)) {

                    const name = `${field.reference}_${field.aggregation}`;
                    acc.customMetrics.push({
                        name,
                        baseDimension: field.reference,
                        aggType: field.aggregation,
                    });
                    acc.metrics.push({ name });
                } else {
                    acc.metrics.push({ name: field.reference });
                }
                return acc;
            },
            { customMetrics: [], metrics: [] },
        ) ?? { customMetrics: [], metrics: [] };
        const pivot = {
            index: this.fieldConfig?.x?.reference
                ? [this.fieldConfig.x?.reference]
                : [],
            on:
                this.fieldConfig?.groupBy?.map(
                    (groupBy) => groupBy.reference,
                ) ?? [],
            values: metrics.map((metric) => metric.name),
        };
        const query: SqlRunnerQuery = {
            sql,
            limit,
            filters,
            sortBy,
            metrics,
            dimensions,
            timeDimensions,
            pivot,
            customMetrics,
        };
        const pivotedChartData = await this.getTransformedData(query);

        this.pivotedChartData = pivotedChartData;

        return pivotedChartData;
    }

    getPivotedTableData():
        | {
              columns: string[];
              rows: RawResultRow[];
          }
        | undefined {
        const transformedData = this.pivotedChartData;
        const firstIndexColumn = getFirstIndexColumns(
            transformedData?.indexColumn,
        );
        if (
            !transformedData ||
            !firstIndexColumn ||
            !transformedData.results ||
            !transformedData.results.length
        ) {
            return undefined;
        }

        return {
            columns: [
                firstIndexColumn.reference,
                ...transformedData.valuesColumns.map(
                    (valueColumn) => valueColumn.pivotColumnName,
                ),
            ],
            rows: transformedData.results,
        };
    }

    getDataDownloadUrl(): string | undefined {
        const transformedData = this.pivotedChartData;
        if (!transformedData) {
            return undefined;
        }

        return transformedData.fileUrl;
    }


    private static convertToPercentageStacking(
        transformedData: PivotChartData,
        xAxisReference: string,
    ): {
        transformedResults: RawResultRow[];
        originalValues: Map<string, Map<string, number>>;
    } {
        const yFieldRefs = transformedData.valuesColumns.map(
            (col) => col.pivotColumnName,
        );

        return transformToPercentageStacking(
            transformedData.results,
            xAxisReference,
            yFieldRefs,
        );
    }

    getSpec(
        display?: CartesianChartDisplay,
        colors?: Organization['chartColors'],
    ): Record<string, AnyType> {
        const transformedData = this.pivotedChartData;

        if (!transformedData) {
            return {};
        }

        const { type } = this;
        const orgColors = colors ?? ECHARTS_DEFAULT_COLORS;

        const DEFAULT_X_AXIS_TYPE = VizIndexType.CATEGORY;

        const defaultSeriesType =
            type === ChartKind.VERTICAL_BAR ? 'bar' : 'line';


        const stackValue = display?.stack;
        const shouldStack =
            stackValue === true ||
            stackValue === StackType.NORMAL ||
            stackValue === StackType.PERCENT;
        const shouldStack100 = stackValue === StackType.PERCENT;

        const xAxisReference = getFirstIndexColumns(
            transformedData?.indexColumn,
        )?.reference;


        let dataToRender = transformedData.results;
        let originalValues: Map<string, Map<string, number>> | undefined;

        if (shouldStack100 && xAxisReference) {
            const result = CartesianChartDataModel.convertToPercentageStacking(
                transformedData,
                xAxisReference,
            );
            dataToRender = result.transformedResults;
            originalValues = result.originalValues;
        }

        const leftYAxisSeriesReferences: string[] = [];
        const rightYAxisSeriesReferences: string[] = [];


        const barSeriesCount = transformedData.valuesColumns.filter(
            (col) =>
                (display?.series?.[col.pivotColumnName]?.type ??
                    display?.series?.[col.referenceField]?.type ??
                    defaultSeriesType) === 'bar',
        ).length;
        const isHorizontal = false;
        const nonStackedBorderRadius = !shouldStack
            ? calculateDynamicBorderRadius(
                  dataToRender.length,
                  barSeriesCount,
                  false,
                  isHorizontal,
              )
            : undefined;

        const originalSeriesIndices = new Map(
            transformedData.valuesColumns.map((column, index) => [
                column,
                index,
            ]),
        );
        let series: SqlRunnerEChartsSeries[] =
            CartesianChartDataModel.getOrderedSeries(
                transformedData.valuesColumns,
                display?.seriesOrder,
            ).map((seriesColumn) => {
                const seriesColumnId = seriesColumn.pivotColumnName;




                const seriesDisplay =
                    display?.series?.[seriesColumnId] ??
                    display?.series?.[seriesColumn.referenceField];

                const seriesColor = seriesDisplay?.color;
                const seriesValueLabelPosition =
                    seriesDisplay?.valueLabelPosition;
                const seriesType = seriesDisplay?.type ?? defaultSeriesType;
                const resolvedSeriesColor =
                    seriesColor ||
                    CartesianChartDataModel.getDefaultColor(
                        originalSeriesIndices.get(seriesColumn) ?? 0,
                        orgColors,
                    );


                const whichYAxis = seriesDisplay?.whichYAxis === 1 ? 1 : 0;
                const seriesFormat =
                    seriesDisplay?.format ??
                    display?.yAxis?.[whichYAxis]?.format;

                const singleYAxisLabel =

                    transformedData.valuesColumns.length === 1 &&
                    display?.yAxis?.[0]?.label
                        ? display.yAxis[0].label
                        : undefined;
                const seriesLabel = singleYAxisLabel ?? seriesDisplay?.label;

                if (whichYAxis === 1) {
                    rightYAxisSeriesReferences.push(seriesColumnId);
                } else {
                    leftYAxisSeriesReferences.push(seriesColumnId);
                }


                const valueLabelStyle = seriesValueLabelPosition
                    ? getValueLabelStyle(
                          seriesValueLabelPosition as
                              | 'left'
                              | 'right'
                              | 'top'
                              | 'bottom'
                              | 'inside',
                          seriesType as CartesianSeriesType,
                          resolvedSeriesColor,
                          seriesDisplay?.valueLabelColor,
                      )
                    : {};


                const itemStyle =
                    seriesType === 'bar' && !shouldStack
                        ? {
                              borderRadius: getBarBorderRadius(
                                  isHorizontal,
                                  true,
                                  nonStackedBorderRadius,
                              ),
                          }
                        : undefined;


                const isLineOrArea = seriesType === CartesianSeriesType.LINE;
                const showSymbol = isLineOrArea && dataToRender.length <= 100;

                return {
                    dimensions: [xAxisReference, seriesColumnId],
                    type: seriesType ?? defaultSeriesType,
                    stack:
                        shouldStack && seriesType === 'bar'
                            ? `stack-${seriesColumn.referenceField}`
                            : undefined,
                    name:
                        seriesLabel ||
                        capitalize(seriesColumnId.toLowerCase()).replaceAll(
                            '_',
                            ' ',
                        ),
                    encode: {
                        x: xAxisReference,
                        y: seriesColumnId,
                    },


                    yAxisIndex: whichYAxis,
                    emphasis: { focus: 'series' },

                    ...(isLineOrArea ? { connectNulls: true } : {}),

                    ...(isLineOrArea
                        ? {
                              showSymbol,
                              symbolSize: showSymbol ? 4 : 0,
                          }
                        : {}),
                    tooltip: {
                        valueFormatter: seriesFormat
                            ? CartesianChartDataModel.getTooltipFormatter(
                                  seriesFormat,
                              )
                            : undefined,
                    },
                    label: seriesValueLabelPosition
                        ? {
                              show: seriesValueLabelPosition !== 'hidden',
                              position: seriesValueLabelPosition,
                              ...valueLabelStyle,

                              formatter:
                                  shouldStack100 || seriesFormat
                                      ? CartesianChartDataModel.getValueFormatter(
                                            seriesFormat,
                                            shouldStack100,
                                        )
                                      : undefined,
                          }
                        : undefined,
                    labelLayout: {
                        hideOverlap: true,
                    },
                    color: resolvedSeriesColor,
                    ...(seriesType === 'bar' ? getBarStyle() : {}),

                    ...(itemStyle ? { itemStyle } : {}),
                };
            });



        if (shouldStack && !shouldStack100 && defaultSeriesType === 'bar') {
            const stackedBarSeriesCount = series.filter(
                (s) => s.type === 'bar',
            ).length;
            const dataPointCount = dataToRender.length;
            const isStacked = true;


            const radius = calculateDynamicBorderRadius(
                dataPointCount,
                stackedBarSeriesCount,
                isStacked,
                isHorizontal,
            );



            series = applyRoundedCornersToSqlRunnerStackData(
                series,
                dataToRender,
                {
                    radius,
                    isHorizontal,
                    legendSelected: undefined,
                },
            );
        }

        const xAxisType =
            display?.xAxis?.type ||
            getFirstIndexColumns(transformedData.indexColumn)?.type ||
            DEFAULT_X_AXIS_TYPE;




        const effectiveDateFormat: string | undefined =
            display?.xAxis?.dateFormat ??
            (xAxisType === VizIndexType.TIME ? 'MMM D, YYYY' : undefined);


        let tooltipConfig = {};
        if (shouldStack100 && xAxisReference && originalValues) {

            tooltipConfig = {
                formatter: createStack100TooltipFormatter(
                    originalValues,
                    (param) => {
                        const { encode, dimensionNames } = param;
                        if (!encode) return undefined;



                        const yField = encode.y;

                        if (typeof yField === 'string') {

                            return yField;
                        }

                        if (!dimensionNames) return undefined;


                        const yFieldIndex = Array.isArray(yField)
                            ? yField[0]
                            : yField;

                        if (typeof yFieldIndex === 'number') {
                            return dimensionNames[yFieldIndex];
                        }

                        return undefined;
                    },
                    xAxisReference,
                    undefined,
                    effectiveDateFormat,
                ),
            };
        } else if (xAxisType === VizIndexType.TIME && xAxisReference) {
            tooltipConfig = {
                axisPointer: {
                    label: {



                        formatter: (params: {
                            seriesData: {
                                value: Record<string, unknown>;
                            }[];
                        }) => {
                            const rawValue =
                                params.seriesData[0]?.value[xAxisReference];
                            if (effectiveDateFormat && rawValue != null) {
                                return formatDateWithPattern(
                                    rawValue as string | number,
                                    effectiveDateFormat,
                                );
                            }
                            return rawValue;
                        },
                    },
                },
            };
        }


        const allSeriesAreLineOrArea = series.every(
            (s) => s.type === 'line' || s.type === 'area',
        );
        const legendIconType = allSeriesAreLineOrArea ? 'line' : 'square';


        const isBarChart = defaultSeriesType === 'bar';
        const gridStyle = isBarChart
            ? getBarChartGridStyle()
            : getLineChartGridStyle();


        const showLegend = transformedData.valuesColumns.length > 1;


        series = assignSeriesZByOrder(series);

        const spec = {


            useUTC: true,
            tooltip: {
                ...getTooltipStyle(),
                trigger: 'axis',
                appendToBody: true,
                axisPointer: getAxisPointerStyle(),
                ...tooltipConfig,
                formatter: buildSqlRunnerCartesianTooltipFormatter({
                    stackValue: display?.stack,
                    flipAxes: false,
                    xFieldId: xAxisReference,
                    originalValues,
                    xAxisDateFormat: effectiveDateFormat,
                }),
                extraCssText: `overflow-y: auto; max-height:280px; ${
                    getTooltipStyle().extraCssText
                }`,
            },
            legend: {
                show: showLegend,
                type: 'scroll',
                ...getLegendStyle(legendIconType),
            },
            grid: {
                left: 60,
                right: 60,
                top: showLegend ? 70 : 60,
                bottom: 60,
                containLabel: true,
                ...gridStyle,
            },
            xAxis: {
                type: xAxisType,
                name:
                    display?.xAxis?.label ||
                    friendlyName(xAxisReference || 'xAxisColumn'),
                nameLocation: 'center',
                nameGap: 30,
                nameTextStyle: getAxisTitleStyle(),
                axisLabel: {
                    ...getAxisLabelStyle(),
                    ...(xAxisType === VizIndexType.TIME && effectiveDateFormat
                        ? {
                              formatter: (value: string | number) =>
                                  formatDateWithPattern(
                                      value,
                                      effectiveDateFormat,
                                  ),
                          }
                        : {}),
                },
                axisLine: getAxisLineStyle(),
                axisTick: getAxisTickStyle(),
                axisPointer: getAxisPointerStyle(),
            },
            yAxis: [
                {
                    type: 'value',
                    position: display?.yAxis?.[0]?.position || 'left',
                    name:
                        leftYAxisSeriesReferences.length > 0
                            ? display?.yAxis?.[0]?.label ||
                              friendlyName(leftYAxisSeriesReferences[0])
                            : '',
                    nameLocation: 'center',
                    nameGap: 50,
                    nameRotate: 90,
                    nameTextStyle: getAxisTitleStyle(),
                    axisLabel: {
                        ...getAxisLabelStyle(),
                        ...(() => {
                            if (shouldStack100) {

                                return {
                                    formatter: '{value}%',
                                };
                            }
                            if (display?.yAxis?.[0]?.format) {
                                return {
                                    formatter:
                                        CartesianChartDataModel.getTooltipFormatter(
                                            display.yAxis[0].format,
                                        ),
                                };
                            }
                            return {};
                        })(),
                    },
                    axisLine: getAxisLineStyle(),
                    axisTick: getAxisTickStyle(),
                    axisPointer: getAxisPointerStyle(),
                    ...(shouldStack100 ? { max: 100 } : {}),
                },
                {
                    type: 'value',
                    position: 'right',
                    name:
                        rightYAxisSeriesReferences.length > 0
                            ? display?.yAxis?.[1]?.label ||
                              friendlyName(rightYAxisSeriesReferences[0])
                            : '',
                    nameLocation: 'center',
                    nameGap: 50,
                    nameRotate: -90,
                    nameTextStyle: getAxisTitleStyle(),
                    axisLabel: {
                        ...getAxisLabelStyle(),
                        ...(display?.yAxis?.[1]?.format
                            ? {
                                  formatter:
                                      CartesianChartDataModel.getTooltipFormatter(
                                          display?.yAxis?.[1].format,
                                      ),
                              }
                            : {}),
                    },
                    axisLine: getAxisLineStyle(),
                    axisTick: getAxisTickStyle(),
                    axisPointer: getAxisPointerStyle(),
                },
            ],
            dataset: {
                id: 'dataset',
                source: dataToRender,
            },
            series,
            textStyle: {
                fontFamily: 'Inter, sans-serif',
            },
        };

        return spec;
    }
}

export type CartesianChartDisplay = {

    seriesOrder?: string[];
    xAxis?: {
        label?: string;
        type?: VizIndexType;
        dateFormat?: string;
    };
    yAxis?: {
        label?: string;
        position?: string;
        format?: Format;
    }[];
    series?: {
        [key: string]: {

            label?: string;
            format?: Format;



            yAxisIndex?: number;
            color?: string;
            type?: CartesianSeriesType.LINE | CartesianSeriesType.BAR;

            valueLabelPosition?: ValueLabelPositionOptions;
            valueLabelColor?: string;

            whichYAxis?: AxisSide;
        };
    };
    legend?: {
        position: 'top' | 'bottom' | 'left' | 'right';
        align: 'start' | 'center' | 'end';
    };
    stack?: boolean | StackType;
};
