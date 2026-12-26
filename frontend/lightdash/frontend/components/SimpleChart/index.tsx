// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getFormattedValue,
    CartesianSeriesType,
    type PivotReference,
} from '@lightdash/common';
import { IconChartBarOff } from '@tabler/icons-react';
import { format as echartsFormat } from 'echarts';
import {
    type EChartsInstance,
    type EChartsReactProps,
    type Opts,
} from 'echarts-for-react/lib/types';
import {
    memo,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type FC,
} from 'react';
import useEchartsCartesianConfig from '../../hooks/echarts/useEchartsCartesianConfig';
import {
    getDisabledLegendEntries,
    useLegendDoubleClickSelection,
    type LegendSelection,
} from '../../hooks/echarts/useLegendDoubleClickSelection';
import LoadingChart from '../common/LoadingChart';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';
import EChartsReact from '../EChartsReactWrapper';
import { isCartesianVisualizationConfig } from '../LightdashVisualization/types';
import { useVisualizationContext } from '../LightdashVisualization/useVisualizationContext';
import { SERIES_FOCUS_ACTION } from './chartSeriesFocus';
import {
    CHART_POINTER_OPTIONS,
    createChartTooltipController,
} from './chartTooltipController';

type EchartsBaseClickEvent = {


    componentType: string;

    seriesType: string;

    seriesIndex: number;

    seriesName: string;

    name: string;

    dataIndex: number;

    data: Object;



    dataType: string;

    value: number | Array<any>;

    color: string;
    event: { event: MouseEvent };
    pivotReference?: PivotReference;
};

export type EchartsSeriesClickEvent = EchartsBaseClickEvent & {
    componentType: 'series';



    data: Record<string, any> | any[];
    seriesIndex: number;
    dimensionNames: string[];

    encode?: { x?: number[]; y?: number[] };
    pivotReference?: PivotReference;



    datasetRow?: Record<string, unknown>;
};

type EchartsClickEvent = EchartsSeriesClickEvent | EchartsBaseClickEvent;

export const EmptyChart = () => { const shuziBiLocale = shuziBiUseLocale(); return (
    <div style={{ height: '100%', width: '100%', padding: '50px 0' }}>
        <SuboptimalState
            title={shuziBiTranslate("lightdash:ui_no_data_available_163afb9d")}
            description={shuziBiTranslate("lightdash:ui_query_metrics_and_dimensions_with_results_343c696b")}
            icon={IconChartBarOff}
        />
    </div>
); };

const isSeriesClickEvent = (
    e: EchartsClickEvent,
): e is EchartsSeriesClickEvent => e.componentType === 'series';

type SimpleChartProps = Omit<EChartsReactProps, 'option'> & {
    isInDashboard: boolean;
    $shouldExpand?: boolean;
    className?: string;
    onScreenshotReady?: () => void;
    onScreenshotError?: () => void;
};






const CANVAS_RENDERER_THRESHOLD = 500;





const CSS_VAR_REGEX = /^var\((--[^,)]+)(?:,\s*(.+))?\)$/;





const resolveCssVariable = (value: string): string => {
    const match = value.match(CSS_VAR_REGEX);
    if (!match) return value;

    const [, varName, fallback] = match;
    const computed = getComputedStyle(
        document.documentElement,
    ).getPropertyValue(varName);
    return computed.trim() || fallback?.trim() || value;
};





const resolveCssVariablesInOptions = <T,>(obj: T): T => {
    if (obj === null || obj === undefined) return obj;
    if (typeof obj === 'string') {
        return resolveCssVariable(obj) as unknown as T;
    }
    if (Array.isArray(obj)) {
        return obj.map(resolveCssVariablesInOptions) as unknown as T;
    }
    if (typeof obj === 'object') {
        const result: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(
            obj as Record<string, unknown>,
        )) {
            result[key] = resolveCssVariablesInOptions(value);
        }
        return result as T;
    }
    return obj;
};


const AXIS_LABEL_HOVER_BAND_PX = 40;

type GridRect = { x: number; y: number; width: number; height: number };

const isDimensionAxis = (axis: { type?: string } | undefined): boolean =>
    axis?.type === 'category' || axis?.type === 'time';



const getPlotPointForAxisHover = (
    eCharts: EChartsInstance,
    x: number,
    y: number,
): { x: number; y: number } | null => {
    const grid: GridRect | undefined = eCharts
        .getModel?.()
        ?.getComponent?.('grid', 0)
        ?.coordinateSystem?.getRect?.();
    if (!grid) return null;

    const isUnderXAxis =
        x >= grid.x &&
        x <= grid.x + grid.width &&
        y > grid.y + grid.height &&
        y <= grid.y + grid.height + AXIS_LABEL_HOVER_BAND_PX;
    const isBesideYAxis =
        y >= grid.y &&
        y <= grid.y + grid.height &&
        x < grid.x &&
        x >= grid.x - AXIS_LABEL_HOVER_BAND_PX;

    if (!isUnderXAxis && !isBesideYAxis) return null;

    const { xAxis, yAxis } = eCharts.getOption() as {
        xAxis?: { type?: string }[];
        yAxis?: { type?: string }[];
    };

    if (isUnderXAxis && isDimensionAxis(xAxis?.[0])) {
        return { x, y: grid.y + grid.height / 2 };
    }
    if (isBesideYAxis && isDimensionAxis(yAxis?.[0])) {
        return { x: grid.x + grid.width / 2, y };
    }

    return null;
};

const SimpleChart: FC<SimpleChartProps> = memo(
    ({ onScreenshotReady, onScreenshotError, ...props }) => {
        const {
            chartRef,
            isLoading,
            onSeriesContextMenu,
            itemsMap,
            resultsData,
            resolvedTimezone,
            visualizationConfig,
            isEditMode,
        } = useVisualizationContext();

        const cartesianChartConfig = isCartesianVisualizationConfig(
            visualizationConfig,
        )
            ? visualizationConfig.chartConfig
            : undefined;

        const persistLegendSelection = useCallback(
            (selected: LegendSelection) => {
                if (!isEditMode || !cartesianChartConfig) return;
                const { selected: previousSelected, ...legend } =
                    cartesianChartConfig.dirtyEchartsConfig?.legend ?? {};
                const disabledEntries = getDisabledLegendEntries(selected);
                if (!disabledEntries && !previousSelected) return;
                cartesianChartConfig.setLegend(
                    disabledEntries
                        ? { ...legend, selected: disabledEntries }
                        : legend,
                );
            },
            [isEditMode, cartesianChartConfig],
        );

        const { selectedLegends, onLegendChange } =
            useLegendDoubleClickSelection(
                cartesianChartConfig?.dirtyEchartsConfig?.legend?.selected,
                persistLegendSelection,
            );

        const [chartWidth, setChartWidth] = useState<number | null>(null);
        const eChartsOptions = useEchartsCartesianConfig(
            selectedLegends,
            props.isInDashboard,
            chartWidth,
        );

        const hasSignaledScreenshotReady = useRef(false);

        useEffect(() => {
            if (hasSignaledScreenshotReady.current || !onScreenshotReady)
                return;

            const isReadyWithData =
                !isLoading &&
                eChartsOptions &&
                resultsData?.hasFetchedAllRows !== false;


            const isReadyEmpty =
                !isLoading && !eChartsOptions && !resultsData?.error;

            if (isReadyWithData || isReadyEmpty) {
                onScreenshotReady();
                hasSignaledScreenshotReady.current = true;
            }
        }, [
            isLoading,
            eChartsOptions,
            resultsData?.hasFetchedAllRows,
            resultsData?.error,
            onScreenshotReady,
        ]);

        useEffect(() => {
            if (hasSignaledScreenshotReady.current || !onScreenshotError)
                return;

            if (resultsData?.error) {
                onScreenshotError();
                hasSignaledScreenshotReady.current = true;
            }
        }, [resultsData?.error, onScreenshotError]);

        useEffect(() => {

            resultsData?.setFetchAll(true);
        }, [resultsData]);

        useEffect(() => {
            const eCharts = chartRef.current?.getEchartsInstance();
            const dom = eCharts?.getDom();
            if (!eCharts || !dom) return;

            let rafId: number | null = null;
            const resizeChart = () => {
                if (rafId !== null) return;
                rafId = requestAnimationFrame(() => {
                    eCharts.resize();
                    rafId = null;
                });
            };


            const observer = new ResizeObserver((entries) => {
                const width = entries[0]?.contentRect.width;
                if (width !== undefined) setChartWidth(Math.round(width));
                resizeChart();
            });
            observer.observe(dom);


            window.addEventListener('resize', resizeChart);

            return () => {
                window.removeEventListener('resize', resizeChart);
                observer.disconnect();
                if (rafId !== null) cancelAnimationFrame(rafId);
            };
        }, [chartRef, eChartsOptions]);

        const onChartContextMenu = useCallback(
            (e: EchartsClickEvent) => {
                if (onSeriesContextMenu) {
                    if (e.event.event.defaultPrevented) {
                        return;
                    }
                    e.event.event.preventDefault();
                    if (isSeriesClickEvent(e)) {
                        const series = (eChartsOptions?.series || [])[
                            e.seriesIndex
                        ];
                        if (series && series.encode) {



                            const datasetRow =
                                eChartsOptions?.dataset?.source?.[e.dataIndex];
                            onSeriesContextMenu(
                                { ...e, datasetRow },
                                eChartsOptions?.series || [],
                            );
                        }
                    }
                }
            },
            [onSeriesContextMenu, eChartsOptions],
        );

        const opts = useMemo<Opts>(() => {
            const baseOpts: Opts = {
                renderer: 'svg',
                ...CHART_POINTER_OPTIONS,

                ...(window.matchMedia('(pointer: coarse)').matches
                    ? { pointerSize: 44 }
                    : {}),
            };

            if (!eChartsOptions) {
                return baseOpts;
            }
            const seriesCount = eChartsOptions.series?.length ?? 0;
            const datasetRows = eChartsOptions.dataset?.source?.length ?? 0;
            const totalDataPoints = seriesCount * datasetRows;

            if (totalDataPoints > CANVAS_RENDERER_THRESHOLD) {
                return { ...baseOpts, renderer: 'canvas' };
            }
            return baseOpts;
        }, [eChartsOptions]);



        const resolvedEChartsOptions = useMemo(() => {
            if (!eChartsOptions || opts.renderer !== 'canvas') {
                return eChartsOptions;
            }
            return resolveCssVariablesInOptions(eChartsOptions);
        }, [eChartsOptions, opts.renderer]);



        useEffect(() => {
            const eCharts = chartRef.current?.getEchartsInstance();
            if (!eCharts || !resolvedEChartsOptions) return;

            const zRender = eCharts.getZr();
            let focusedSeries: number | null = null;
            const controller = createChartTooltipController<any>({
                dispatchAction: (action) => eCharts.dispatchAction(action),
                focusItem: (item) => {
                    const nextSeries = item?.seriesIndex ?? null;
                    if (nextSeries === focusedSeries || eCharts.isDisposed())
                        return;
                    focusedSeries = nextSeries;
                    eCharts.dispatchAction({
                        type: SERIES_FOCUS_ACTION,
                        seriesIndex: nextSeries,
                    });
                },
                containsPoint: ({ x, y }) =>
                    eCharts.containPixel({ gridIndex: 0 }, [x, y]),
                projectAxisPoint: ({ x, y }) =>
                    getPlotPointForAxisHover(eCharts, x, y),
                formatItem: (param) => {


                    let axisValueLabel = param.name;
                    if (
                        param.value !== null &&
                        typeof param.value === 'object' &&
                        !Array.isArray(param.value)
                    ) {
                        const dimensionIndex = param.encode?.x?.[0];
                        const dim =
                            dimensionIndex !== undefined
                                ? param.dimensionNames[dimensionIndex]
                                : '';
                        const axisValue = param.value[dim];
                        axisValueLabel = itemsMap
                            ? getFormattedValue(
                                  axisValue,
                                  dim,
                                  itemsMap,
                                  true,
                                  undefined,
                                  undefined,
                                  resolvedTimezone,
                              )
                            : axisValue;
                    }
                    return (resolvedEChartsOptions.tooltip.formatter as any)([
                        {
                            ...param,
                            axisValueLabel,
                            marker: echartsFormat.getTooltipMarker(param.color),
                        },
                    ]);
                },
            });
            const onMouseOver = (params: any) => {
                const series = resolvedEChartsOptions.series ?? [];
                const hoveredSeries = series[params.seriesIndex];


                if (
                    params.componentType === 'series' &&
                    series.length > 1 &&
                    hoveredSeries &&
                    (hoveredSeries.type !== CartesianSeriesType.LINE ||
                        hoveredSeries.showSymbol)
                ) {
                    controller.setItem(params);
                }
            };
            const onMouseOut = () => controller.setItem(null);
            const onMouseMove = ({
                offsetX,
                offsetY,
            }: {
                offsetX: number;
                offsetY: number;
            }) => controller.move({ x: offsetX, y: offsetY });

            eCharts.on('mouseover', onMouseOver);
            eCharts.on('mouseout', onMouseOut);
            zRender.on('mousemove', onMouseMove);
            zRender.on('globalout', controller.leave);
            return () => {
                controller.dispose();
                if (!eCharts.isDisposed()) {
                    eCharts.off('mouseover', onMouseOver);
                    eCharts.off('mouseout', onMouseOut);
                    zRender.off('mousemove', onMouseMove);
                    zRender.off('globalout', controller.leave);
                }
            };
        }, [chartRef, resolvedEChartsOptions, itemsMap, resolvedTimezone]);





        const onEvents = useMemo(
            () => ({
                contextmenu: onChartContextMenu,
                click: onChartContextMenu,
                legendselectchanged: onLegendChange,
            }),
            [onChartContextMenu, onLegendChange],
        );

        if (resultsData?.error) return <EmptyChart />;
        if (isLoading) return <LoadingChart />;
        if (!eChartsOptions) return <EmptyChart />;

        return (
            <EChartsReact
                className={props.className}
                style={
                    props.$shouldExpand
                        ? {
                              minHeight: 'inherit',
                              height: '100%',
                              width: '100%',
                          }
                        : {
                              minHeight: 'inherit',

                              width: '100%',
                          }
                }
                ref={chartRef}
                option={resolvedEChartsOptions ?? eChartsOptions}
                notMerge
                lazyUpdate={props.isInDashboard}
                opts={opts}
                onEvents={onEvents}
                {...props}
            />
        );
    },
);

export default SimpleChart;
