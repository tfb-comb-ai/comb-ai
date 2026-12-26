// @ts-nocheck
import { getReadableColor, getReadableTextColor } from '../../../utils/colors';
import { GRAY_9 } from './themeColors';






export const getReferenceLineStyle = (
    lineColor?: string,
    backgroundColor?: string,
) => {
    const defaultLineColor = lineColor || GRAY_9;

    const adjustedLineColor = backgroundColor
        ? getReadableColor(defaultLineColor, backgroundColor)
        : defaultLineColor;

    return {
        emphasis: {
            disabled: true,
        },
        lineStyle: {
            color: adjustedLineColor,
            type: [2, 3] as const,
            width: 2,
        },
        label: {
            show: true,
            position: 'start' as const,
            distance: -4,
            formatter: (params: { name?: string; value?: number | string }) => {
                const text = params.name || String(params.value || '');

                const maxChars = 15;
                return text.length > maxChars
                    ? `${text.substring(0, maxChars)}...`
                    : text;
            },
            backgroundColor: adjustedLineColor,
            color: getReadableTextColor(adjustedLineColor),
            borderWidth: 1,
            borderColor: adjustedLineColor,
            padding: [2, 4],
            borderRadius: 4,
            fontSize: 11,
            fontWeight: 500,
        },
    };
};
