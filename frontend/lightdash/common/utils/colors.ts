// @ts-nocheck
import Color from 'colorjs.io';
import type {
    ConditionalFormattingColorRange,
    ConditionalFormattingMinMax,
} from '../types/conditionalFormatting';

const IS_HEX_CODE_COLOR_REGEX =
    /^#([a-fA-F0-9]{3}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/;

export const isHexCodeColor = (color: string): boolean =>
    IS_HEX_CODE_COLOR_REGEX.test(color);






export const getInvalidHexColors = (colors: string[]): string[] =>
    colors.filter((color) => !isHexCodeColor(color));






export const cleanColorArray = (colors: string[]): string[] =>
    colors.map((color) => color.trim()).filter((color) => color.length > 0);







export const getReadableTextColor = (backgroundColor: string): string => {
    try {
        const onWhite = Math.abs(Color.contrastAPCA('white', backgroundColor));
        const onBlack = Math.abs(Color.contrastAPCA('black', backgroundColor));
        return onWhite > onBlack ? 'white' : 'black';
    } catch (e) {

        return 'black';
    }
};

const getColorInterpolator = (colorRange: ConditionalFormattingColorRange) => {
    if (!isHexCodeColor(colorRange.start) || !isHexCodeColor(colorRange.end)) {
        return undefined;
    }

    return Color.range(new Color(colorRange.start), new Color(colorRange.end), {
        space: 'srgb',
    });
};







export const getColorFromRange = (
    value: number,
    colorRange: ConditionalFormattingColorRange,
    minMaxRange: ConditionalFormattingMinMax,
): string | undefined => {
    const interpolateColor = getColorInterpolator(colorRange);
    if (!interpolateColor) return undefined;

    const { min, max } = minMaxRange;
    if (min > max || value < min || value > max) {
        return undefined;
    }

    if (min === max) {
        return interpolateColor(1).toString({ format: 'hex' });
    }

    const percentage = (value - min) / (max - min);

    return interpolateColor(percentage).toString({ format: 'hex' });
};









export const getReadableColor = (
    foregroundColor: string,
    backgroundColor: string,
    targetContrast: number = 4.5,
): string => {
    try {
        const fg = new Color(foregroundColor);
        const bg = new Color(backgroundColor);

        const currentContrast = Math.abs(fg.contrast(bg, 'WCAG21'));
        if (currentContrast >= targetContrast) {
            return foregroundColor;
        }

        const fgLCH = fg.to('lch');
        const originalLightness = fgLCH.l;

        let bestColor = fg;
        let bestDelta = Infinity;


        for (
            let lightness = originalLightness;
            lightness <= 100;
            lightness += 5
        ) {
            const testColor = fgLCH.clone();
            testColor.l = lightness;
            const contrast = Math.abs(testColor.contrast(bg, 'WCAG21'));

            if (contrast >= targetContrast) {
                const delta = Math.abs(lightness - originalLightness);
                if (delta < bestDelta) {
                    bestColor = testColor;
                    bestDelta = delta;
                }
                break;
            }
        }


        for (
            let lightness = originalLightness;
            lightness >= 0;
            lightness -= 5
        ) {
            const testColor = fgLCH.clone();
            testColor.l = lightness;
            const contrast = Math.abs(testColor.contrast(bg, 'WCAG21'));

            if (contrast >= targetContrast) {
                const delta = Math.abs(lightness - originalLightness);
                if (delta < bestDelta) {
                    bestColor = testColor;
                    bestDelta = delta;
                }
                break;
            }
        }
        return bestColor.to('srgb').toString({ format: 'hex' });
    } catch (e) {
        return foregroundColor;
    }
};
