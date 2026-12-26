// @ts-nocheck
import { AXIS_TITLE_COLOR, GRAY_4, GRAY_5, GRAY_7, WHITE } from './themeColors';

export const DEFAULT_AXIS_LABEL_FONT_SIZE = 11.5;
export const DEFAULT_AXIS_TITLE_FONT_SIZE = 12;




export const getAxisLabelStyle = (fontSize?: number) => ({
    color: GRAY_7,
    fontWeight: '500',
    fontSize: fontSize ?? DEFAULT_AXIS_LABEL_FONT_SIZE,
});




export const getAxisTitleStyle = (fontSize?: number) => ({
    color: AXIS_TITLE_COLOR,
    fontWeight: '500',
    fontSize: fontSize ?? DEFAULT_AXIS_TITLE_FONT_SIZE,
});




export const getAxisLineStyle = () => ({
    show: true,
    lineStyle: {
        color: GRAY_4,
        type: 'solid' as const,
    },
});





export const getAxisTickStyle = (show?: boolean) => ({


    show: show ?? true,
    lineStyle: {
        color: GRAY_4,
        type: 'solid' as const,
    },
});





export const getAxisPointerStyle = (useLinePointer: boolean = false) => {
    if (useLinePointer) {
        return {
            type: 'line' as const,
            lineStyle: {
                color: GRAY_5,
                type: [4, 2],
                width: 1,
            },
            label: {
                show: true,
                fontWeight: 500,
                fontSize: 11,
                color: WHITE,
                backgroundColor: GRAY_7,
            },
        };
    }

    return {
        type: 'shadow' as const,
        label: {
            show: true,
            fontWeight: 500,
            fontSize: 11,
            color: WHITE,
            backgroundColor: GRAY_7,
        },
    };
};
