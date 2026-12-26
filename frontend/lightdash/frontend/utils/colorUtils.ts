// @ts-nocheck
import {
    getColorFromRange,
    type ConditionalFormattingColorRange,
} from '@lightdash/common';
import Color from 'colorjs.io';
import { DARK_MODE_COLORS } from '../theme';

export { getColorFromRange };




export const transformColorsForDarkMode = (
    colorRange: ConditionalFormattingColorRange,
): ConditionalFormattingColorRange => {
    let startColor = colorRange.start;
    let endColor = colorRange.end;

    const startColorLuminance = new Color(startColor).get('lch.l');
    const endColorLuminance = new Color(endColor).get('lch.l');


    const isStartLight = startColorLuminance > 85;
    const isEndLight = endColorLuminance > 85;

    const isStartDark = startColorLuminance < 15;
    const isEndDark = endColorLuminance < 15;

    if (isStartLight && isEndDark) {


        startColor = DARK_MODE_COLORS.SUBTLE_GRAY;
        endColor = DARK_MODE_COLORS.CONTRAST_GRAY;
    } else if (isStartDark && isEndLight) {


        startColor = DARK_MODE_COLORS.CONTRAST_GRAY;
        endColor = DARK_MODE_COLORS.SUBTLE_GRAY;
    } else {

        if (isStartLight) {

            startColor = DARK_MODE_COLORS.SUBTLE_GRAY;
        }
        if (isStartDark) {

            startColor = DARK_MODE_COLORS.SUBTLE_GRAY;
        }
        if (isEndLight) {

            endColor = DARK_MODE_COLORS.SUBTLE_GRAY;
        }
        if (isEndDark) {

            endColor = DARK_MODE_COLORS.SUBTLE_GRAY;
        }
    }

    return { start: startColor, end: endColor };
};





export const interpolateMultiColor = (colors: string[], t: number): string => {
    if (colors.length === 0) return '#888888';
    if (colors.length === 1) return colors[0];


    const clampedT = Math.max(0, Math.min(1, t));


    const segmentCount = colors.length - 1;
    const segmentIndex = Math.min(
        Math.floor(clampedT * segmentCount),
        segmentCount - 1,
    );


    const segmentStart = segmentIndex / segmentCount;
    const segmentEnd = (segmentIndex + 1) / segmentCount;
    const localT = (clampedT - segmentStart) / (segmentEnd - segmentStart);


    const startColor = new Color(colors[segmentIndex]);
    const endColor = new Color(colors[segmentIndex + 1]);

    const range = Color.range(startColor, endColor, { space: 'oklab' });

    return range(localT).toString({ format: 'hex' });
};





export const createMultiColorScale = (
    min: number,
    max: number,
    colors: string[],
): ((value: number) => string) => {
    if (colors.length === 0) return () => '#888888';
    if (colors.length === 1) return () => colors[0];
    if (max === min) return () => colors[Math.floor(colors.length / 2)];

    return (value: number): string => {

        const clampedValue = Math.max(min, Math.min(max, value));

        const t = (clampedValue - min) / (max - min);
        return interpolateMultiColor(colors, t);
    };
};
