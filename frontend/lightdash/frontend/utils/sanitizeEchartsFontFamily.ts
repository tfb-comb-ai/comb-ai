// @ts-nocheck
export const sanitizeEchartsFontFamily = (
    fontFamily: string | undefined,
): string | undefined => {
    if (!fontFamily) return undefined;




    return fontFamily.replaceAll('"', "'");
};
