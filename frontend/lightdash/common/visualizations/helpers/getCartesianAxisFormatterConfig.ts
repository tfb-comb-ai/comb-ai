// @ts-nocheck
import type { AnyType } from '../../types/any';
import {
    DimensionType,
    isDimension,
    isField,
    isTableCalculation,
    type ItemsMap,
} from '../../types/field';
import { TimeFrames } from '../../types/timeFrames';
import { formatItemValue, hasFormatting } from '../../utils/formatting';
import { isTimeInterval, timeFrameConfigs } from '../../utils/timeFrames';











export const getCartesianAxisFormatterConfig = ({
    axisItem,
    longestLabelWidth,
    rotate,
    defaultNameGap,
    show,
    parameters,
    timezone,
    displayTimezone,
}: {
    axisItem: ItemsMap[string] | undefined;
    longestLabelWidth?: number;
    rotate?: number;
    defaultNameGap?: number;
    show?: boolean;
    parameters?: Record<string, unknown>;
    timezone?: string;
    displayTimezone?: string;
}) => {


    if (!show) {
        return {
            axisLabel: undefined,
            axisLine: {
                show,
            },
            axisTick: {
                show,
            },
        };
    }

    const isTimestamp =
        isField(axisItem) &&
        (axisItem.type === DimensionType.DATE ||
            axisItem.type === DimensionType.TIMESTAMP);

    const hasFormattingConfig = !isTimestamp && hasFormatting(axisItem);
    const axisMinInterval =
        isDimension(axisItem) &&
        axisItem.timeInterval &&
        isTimeInterval(axisItem.timeInterval) &&
        timeFrameConfigs[axisItem.timeInterval].getAxisMinInterval();

    const axisLabelFormatter =
        isDimension(axisItem) &&
        axisItem.timeInterval &&
        isTimeInterval(axisItem.timeInterval) &&
        timeFrameConfigs[axisItem.timeInterval].getAxisLabelFormatter();

    const axisConfig: Record<string, unknown> = {};

    if (axisItem && (hasFormattingConfig || axisMinInterval)) {
        axisConfig.axisLabel = {
            formatter: (value: AnyType) =>
                formatItemValue(
                    axisItem,
                    value,
                    true,
                    parameters,
                    timezone,
                    displayTimezone,
                ),
        };
        axisConfig.axisPointer = {
            label: {
                formatter: (value: unknown) =>
                    value &&
                    typeof value === 'object' &&
                    'value' in value &&
                    value.value !== undefined
                        ? formatItemValue(
                              axisItem,
                              value.value,
                              true,
                              parameters,
                              timezone,
                              displayTimezone,
                          )
                        : undefined,
            },
        };
    } else if (axisLabelFormatter) {
        axisConfig.axisLabel = {
            formatter: axisLabelFormatter,
            rich: {
                bold: {
                    fontWeight: 'bold',
                },
            },
        };
        axisConfig.axisPointer = {
            label: {
                formatter: (value: unknown) =>
                    value &&
                    typeof value === 'object' &&
                    'value' in value &&
                    value.value !== undefined
                        ? formatItemValue(
                              axisItem,
                              value.value,
                              true,
                              parameters,
                              timezone,
                              displayTimezone,
                          )
                        : undefined,
            },
        };
    } else if (
        axisItem !== undefined &&
        isTableCalculation(axisItem) &&
        axisItem.type === undefined
    ) {
        axisConfig.axisLabel = {
            formatter: (value: AnyType) =>
                formatItemValue(axisItem, value, false, parameters, timezone),
        };
        axisConfig.axisPointer = {
            label: {
                formatter: (value: unknown) =>
                    value &&
                    typeof value === 'object' &&
                    'value' in value &&
                    value.value !== undefined
                        ? formatItemValue(
                              axisItem,
                              value.value,
                              false,
                              parameters,
                              timezone,
                          )
                        : undefined,
            },
        };
    } else if (
        axisItem &&
        isDimension(axisItem) &&
        axisItem.timeInterval &&
        isTimeInterval(axisItem.timeInterval)
    ) {


        switch (axisItem.timeInterval) {
            case TimeFrames.WEEK_NUM:
            case TimeFrames.WEEK:
                axisConfig.axisLabel = {
                    formatter: (value: AnyType) =>
                        formatItemValue(
                            axisItem,
                            value,
                            true,
                            parameters,
                            timezone,
                        ),
                };

                axisConfig.axisPointer = {
                    label: {
                        formatter: (value: unknown) =>
                            value &&
                            typeof value === 'object' &&
                            'value' in value &&
                            value.value !== undefined
                                ? formatItemValue(
                                      axisItem,
                                      value.value,
                                      true,
                                      parameters,
                                  )
                                : undefined,
                    },
                };
                break;
            default:
        }
    }
    if (axisMinInterval) {
        axisConfig.minInterval = axisMinInterval;
    }

    axisConfig.nameGap = defaultNameGap || 0;
    if (rotate) {
        const rotateRadians = (rotate * Math.PI) / 180;
        const oppositeSide = (longestLabelWidth || 0) * Math.sin(rotateRadians);
        axisConfig.axisLabel = {
            ...(axisConfig.axisLabel || {}),
            rotate,
            margin: 12,
        };
        axisConfig.nameGap = oppositeSide + 15;
    } else {
        axisConfig.axisLabel = {
            ...(axisConfig.axisLabel || {}),
            hideOverlap: true,
        };
    }

    return axisConfig;
};
