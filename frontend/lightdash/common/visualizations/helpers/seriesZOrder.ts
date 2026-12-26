// @ts-nocheck
export const SERIES_Z_BASE = 2;


export const REFERENCE_LINE_Z = 5;

type ZOrderableSeries = {
    z?: number;
    markLine?: { z?: number; [key: string]: unknown };
};



export const assignSeriesZByOrder = <T extends ZOrderableSeries>(
    series: T[],
): T[] =>
    series.map((serie, index) => ({
        ...serie,
        z: SERIES_Z_BASE + index / series.length,
        ...(serie.markLine
            ? { markLine: { ...serie.markLine, z: REFERENCE_LINE_Z } }
            : {}),
    }));
