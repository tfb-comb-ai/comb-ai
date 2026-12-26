// @ts-nocheck
import { CartesianSeriesType, type Series } from '../../../types/savedCharts';
import { getReadableTextColor } from '../../../utils/colors';
import { BACKGROUND, FOREGROUND } from './themeColors';






export type EChartsLabelPosition =
    | NonNullable<NonNullable<Series['label']>['position']>
    | 'insideTop'
    | 'insideRight';









export const getValueLabelStyle = (
    position: EChartsLabelPosition | undefined,
    type: Series['type'],
    backgroundColor?: string,
    color?: string,
) => {
    const isInside = position?.startsWith('inside') ?? false;

    const base = {
        fontSize: 11,
        fontWeight: isInside ? '400' : '500',
        color: color ?? backgroundColor ?? FOREGROUND,
    } as const;


    if (isInside && type === CartesianSeriesType.BAR && backgroundColor) {
        return {
            ...base,
            fontSize: 10,
            color: color ?? getReadableTextColor(backgroundColor),
            backgroundColor,
            borderRadius: 4,
            padding: [1, 2],
        };
    }


    if (
        isInside &&
        (type === CartesianSeriesType.LINE || type === CartesianSeriesType.AREA)
    ) {
        return {
            ...base,
            textBorderColor: BACKGROUND,
            textBorderWidth: 1.5,
            textBorderType: 'solid',
        };
    }

    return base;
};
