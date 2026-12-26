// @ts-nocheck
import { getReadableTextColor } from '../../../utils/colors';
import { BACKGROUND, GRAY_3, GRAY_6, GRAY_7 } from './themeColors';





export const calculateBorderRadiusForSlice = (percent: number): number => {
    const MAX_RADIUS = 4;
    const MIN_RADIUS = 2;
    const THRESHOLD_PERCENT = 2;

    if (percent >= THRESHOLD_PERCENT) {
        return MAX_RADIUS;
    }


    const scale = percent / THRESHOLD_PERCENT;
    return MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * scale;
};






export const getPieSliceStyle = (isDonut: boolean) =>
    isDonut
        ? {
              itemStyle: {
                  borderColor: BACKGROUND,
                  borderWidth: 2,
              },
          }
        : {};




export const getPieExternalLabelStyle = (color?: string) => ({
    fontSize: 12,
    lineHeight: 18,

    rich: {
        name: {
            color: color ?? GRAY_6,
            fontWeight: 500,
            fontSize: 12,
            lineHeight: 18,
        },
        value: {
            color: color ?? GRAY_7,
            fontWeight: 600,
            fontSize: 12,
            lineHeight: 18,
        },
    },
});




export const getPieLabelLineStyle = () => ({
    lineStyle: {
        color: GRAY_3,
    },
});




export const getPieInternalLabelStyle = (
    sliceColor?: string,
    color?: string,
) => ({
    fontWeight: 500,
    fontSize: 12,
    ...(color || sliceColor
        ? {
              color:
                  color ??
                  (sliceColor ? getReadableTextColor(sliceColor) : undefined),
          }
        : {}),
});
