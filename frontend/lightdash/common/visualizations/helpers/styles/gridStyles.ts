// @ts-nocheck
import { GRAY_1, GRAY_2 } from './themeColors';




export const getLineChartGridStyle = () => ({
    show: true,
    lineStyle: {
        color: GRAY_1,
        type: 'solid' as const,
    },
});




export const getBarChartGridStyle = () => ({
    show: true,
    lineStyle: {
        color: GRAY_2,
        type: [3, 3] as const,
    },
});
