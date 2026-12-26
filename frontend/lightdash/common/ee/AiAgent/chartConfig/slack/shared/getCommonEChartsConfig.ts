// @ts-nocheck
import { type EChartsOption } from 'echarts';
import { getAxisPointerStyle } from '../../../../../visualizations/helpers/styles/axisStyles';
import { getLegendStyle } from '../../../../../visualizations/helpers/styles/legendStyles';
import { getTooltipStyle } from '../../../../../visualizations/helpers/styles/tooltipStyles';

type GetCommonEChartsConfigParams = {
    title?: string;
    showLegend: boolean;
    chartData: Record<string, unknown>[];
    xAxisLabel?: string | null;
    yAxisLabel?: string | null;
    secondaryYAxisLabel?: string | null;

    useLinePointer?: boolean;

    showTooltip?: boolean;
};

const FONT_FAMILY = '"Inter", "Noto Sans JP", "Noto Sans CJK JP", sans-serif';




export const getCommonEChartsConfig = ({
    title,
    showLegend,
    chartData,
    xAxisLabel,
    yAxisLabel,
    secondaryYAxisLabel,
    useLinePointer = false,
    showTooltip = false,
}: GetCommonEChartsConfigParams): Pick<
    EChartsOption,
    | 'title'
    | 'legend'
    | 'grid'
    | 'animation'
    | 'backgroundColor'
    | 'dataset'
    | 'graphic'
    | 'tooltip'
    | 'textStyle'
> => {
    const graphicElements = [];


    if (xAxisLabel) {
        graphicElements.push({
            type: 'text',
            left: 'center',
            bottom: 10,
            style: {
                text: xAxisLabel,
                fontSize: 12,
                fontWeight: 500,
                fontFamily: FONT_FAMILY,
            },
        });
    }


    if (yAxisLabel) {
        graphicElements.push({
            type: 'text',
            left: 10,
            top: 'center',
            rotation: Math.PI / 2,
            style: {
                text: yAxisLabel,
                fontSize: 12,
                fontWeight: 500,
                fontFamily: FONT_FAMILY,
            },
        });
    }


    if (secondaryYAxisLabel) {
        graphicElements.push({
            type: 'text',
            right: 10,
            top: 'center',
            rotation: Math.PI / 2,
            style: {
                text: secondaryYAxisLabel,
                fontSize: 12,
                fontWeight: 500,
                fontFamily: FONT_FAMILY,
            },
        });
    }

    const legendBase = getLegendStyle('square');

    return {
        textStyle: {
            fontFamily: FONT_FAMILY,
        },
        ...(title
            ? {
                  title: {
                      text: title,
                      left: 'center',
                      top: 10,
                      textStyle: {
                          fontSize: 16,
                          fontWeight: 'bold' as const,
                          fontFamily: FONT_FAMILY,
                      },
                  },
              }
            : {}),
        tooltip: {
            show: showTooltip,
            trigger: 'axis' as const,
            ...getTooltipStyle({ appendToBody: false }),
            axisPointer: {
                ...getAxisPointerStyle(useLinePointer),
                label: {
                    show: true,
                    fontWeight: 500,
                    fontSize: 11,
                },
            },
        },
        legend: {
            show: showLegend,
            type: 'scroll' as const,
            orient: 'horizontal' as const,
            top: title ? 40 : 10,
            left: 'center' as const,
            padding: [5, 10],
            ...legendBase,
        },
        grid: {
            containLabel: true,
            left: '5%',
            right: '5%',

            top: (() => {
                if (title && showLegend) return 90;
                if (title) return 60;
                if (showLegend) return 50;
                return 30;
            })(),
            bottom: 60,
        },
        animation: false,
        backgroundColor: '#fff',
        dataset: {
            source: chartData,
            dimensions: Object.keys(chartData[0] || {}),
        },
        ...(graphicElements.length > 0 ? { graphic: graphicElements } : {}),
    };
};
