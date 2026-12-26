// @ts-nocheck
/* eslint-disable no-plusplus */
/* eslint-disable no-continue */
import { type AnyType } from '../../../types/any';
import { type RawResultRow } from '../../../types/results';
import { CartesianSeriesType } from '../../../types/savedCharts';
import { type EChartsSeries, type SqlRunnerEChartsSeries } from '../../types';
import { GRAY_9 } from './themeColors';









export const calculateDynamicBorderRadius = (
    dataPointCount: number,
    seriesCount: number,
    isStacked: boolean,
    isHorizontal: boolean = false,
): number => {


    const estimatedChartSize = isHorizontal ? 200 : 600;
    const barCategoryGap = 0.25;

    const categorySize = estimatedChartSize / dataPointCount;


    const barGroupSize = categorySize * (1 - barCategoryGap);


    const barSize = isStacked ? barGroupSize : barGroupSize / seriesCount;


    const dynamicRadius = Math.max(2, Math.min(4, barSize * 0.15));

    return Math.round(dynamicRadius);
};







export const getBarBorderRadius = (
    isHorizontal: boolean,
    isStackEnd: boolean,
    radius: number = 4,
): number | number[] => {
    if (!isStackEnd) {
        return 0;
    }



    return isHorizontal ? [0, radius, radius, 0] : [radius, radius, 0, 0];
};




export const getBarStyle = () => ({
    barCategoryGap: '25%',
});





export const getBarTotalLabelStyle = () => ({
    color: GRAY_9,
    fontWeight: '500',
    fontSize: 11,
});








export const getIndexFromEncode = (
    enc: EChartsSeries['encode'] | SqlRunnerEChartsSeries['encode'],
    dimNames: string[] | undefined,
    which: 'x' | 'y',
): number | undefined => {
    const e = enc?.[which];
    if (typeof e === 'number') return e;
    if (Array.isArray(e)) return typeof e[0] === 'number' ? e[0] : undefined;
    if (typeof e === 'string') {
        const idx = dimNames ? dimNames.indexOf(e) : undefined;
        return idx != null && idx >= 0 ? idx : undefined;
    }
    return undefined;
};

type LegendValues = { [name: string]: boolean } | undefined;





export const applyRoundedCornersToSqlRunnerStackData = (
    series: SqlRunnerEChartsSeries[],
    rows: RawResultRow[],
    {
        radius = 4,
        isHorizontal = false,
        legendSelected,
    }: {
        radius?: number;
        isHorizontal?: boolean;
        legendSelected?: { [name: string]: boolean } | undefined;
    } = {},
): SqlRunnerEChartsSeries[] => {
    const out = series.map((s) => ({ ...s }));
    const indexMap = new Map<SqlRunnerEChartsSeries, number>();
    series.forEach((s, i) => indexMap.set(s, i));

    const isVisible = (s: SqlRunnerEChartsSeries) => {
        if (!legendSelected) return true;
        const name =
            s.name || (Array.isArray(s.dimensions) ? s.dimensions[1] : '');
        if (!name) return true;
        return legendSelected[name] ?? true;
    };

    const getDimNames = (s: SqlRunnerEChartsSeries) =>
        (s.dimensions || []).filter(Boolean) as string[];

    const getHashFromEncode = (s: SqlRunnerEChartsSeries, which: 'x' | 'y') =>
        (s.encode?.[which] as string | undefined) || undefined;


    const stacks: Record<string, SqlRunnerEChartsSeries[]> = {};
    series.forEach((s) => {
        if (s.type === 'bar' && s.stack) {
            (stacks[s.stack] ||= []).push(s);
        }
    });

    Object.values(stacks).forEach((group) => {
        if (!group.length) return;

        const topPosAt: number[] = rows.map(() => -1);
        const topNegAt: number[] = rows.map(() => -1);


        for (let i = group.length - 1; i >= 0; i--) {
            const s = group[i];
            if (!isVisible(s)) continue;

            const valHash = isHorizontal
                ? getHashFromEncode(s, 'x')
                : getHashFromEncode(s, 'y');
            for (let r = 0; r < rows.length; r++) {

                const raw = valHash ? rows[r]?.[valHash] : undefined;
                let v: number | null = null;
                if (typeof raw === 'number') {
                    v = raw;
                } else if (Number.isFinite(Number(raw))) {
                    v = Number(raw);
                }
                if (v == null || v === 0) continue;
                if (v > 0 && topPosAt[r] === -1) topPosAt[r] = i;
                if (v < 0 && topNegAt[r] === -1) topNegAt[r] = i;
            }
        }


        group.forEach((s, gi) => {
            const outIdx = indexMap.get(s);
            if (outIdx === undefined) return;

            const dimNames = getDimNames(s);
            const xIdx = getIndexFromEncode(s.encode, dimNames, 'x') ?? 0;
            const yIdx = getIndexFromEncode(s.encode, dimNames, 'y') ?? 1;

            const xHash = getHashFromEncode(s, 'x');
            const yHash = getHashFromEncode(s, 'y');

            const data = rows.map((row, r) => {
                const catHash = isHorizontal ? yHash : xHash;
                const valHash = isHorizontal ? xHash : yHash;


                const cat = catHash ? row[catHash] : undefined;
                const raw = valHash ? row[valHash] : undefined;
                let v: number | null = null;
                if (typeof raw === 'number') {
                    v = raw;
                } else if (Number.isFinite(Number(raw))) {
                    v = Number(raw);
                }

                const value: AnyType[] = [];
                if (isHorizontal) {
                    value[xIdx] = v;
                    value[yIdx] = cat;
                } else {
                    value[xIdx] = cat;
                    value[yIdx] = v;
                }

                if (v == null) return { value };

                const isTopPos = v > 0 && topPosAt[r] === gi;
                const isTopNeg = v < 0 && topNegAt[r] === gi;
                if (!isTopPos && !isTopNeg) return { value };

                let borderRadius: number | number[] = 0;
                if (isHorizontal) {
                    borderRadius = isTopPos
                        ? [0, radius, radius, 0]
                        : [radius, 0, 0, radius];
                } else {
                    borderRadius = isTopPos
                        ? [radius, radius, 0, 0]
                        : [0, 0, radius, radius];
                }

                return {
                    value,
                    itemStyle: { ...(s.itemStyle || {}), borderRadius },
                };
            });

            out[outIdx] = { ...out[outIdx], data };
        });
    });

    return out;
};

















export const applyRoundedCornersToStackData = (
    series: EChartsSeries[],
    rows: Record<string, unknown>[],
    {
        radius = 4,
        isHorizontal = false,
        legendSelected,
    }: {
        radius?: number;
        isHorizontal?: boolean;
        legendSelected?: LegendValues;
    } = {},
): EChartsSeries[] => {
    const out = series.map((s) => ({ ...s }));
    const indexMap = new Map<EChartsSeries, number>();
    series.forEach((s, i) => indexMap.set(s, i));

    const isVisible = (s: EChartsSeries) => {
        if (!legendSelected) return true;
        const name = s.name || s.dimensions?.[1]?.displayName || '';
        if (!name) return true;
        return legendSelected[name] ?? true;
    };

    const getDimNames = (s: EChartsSeries) =>
        (s.dimensions || [])
            .map((d) => (typeof d === 'string' ? d : d?.name))
            .filter(Boolean) as string[];

    const getHashFromEncode = (s: EChartsSeries, which: 'x' | 'y') =>
        (s.encode?.[which] as string | undefined) || undefined;


    const stacks: Record<string, EChartsSeries[]> = {};
    series.forEach((s) => {
        if (s.type === CartesianSeriesType.BAR && s.stack) {
            (stacks[s.stack] ||= []).push(s);
        }
    });

    Object.values(stacks).forEach((group) => {
        if (!group.length) return;

        const topPosAt: number[] = rows.map(() => -1);
        const topNegAt: number[] = rows.map(() => -1);


        for (let i = group.length - 1; i >= 0; i--) {
            const s = group[i];
            if (!isVisible(s)) continue;


            const valHash = isHorizontal
                ? getHashFromEncode(s, 'x')
                : getHashFromEncode(s, 'y');
            for (let r = 0; r < rows.length; r++) {
                const raw = valHash ? rows[r]?.[valHash] : undefined;
                let v: number | null = null;
                if (typeof raw === 'number') {
                    v = raw;
                } else if (Number.isFinite(Number(raw))) {
                    v = Number(raw);
                }
                if (v == null || v === 0) continue;

                if (v > 0 && topPosAt[r] === -1) topPosAt[r] = i;
                if (v < 0 && topNegAt[r] === -1) topNegAt[r] = i;
            }
        }


        group.forEach((s, gi) => {
            const outIdx = indexMap.get(s);
            if (outIdx === undefined) return;

            const dimNames = getDimNames(s);
            const xIdx = getIndexFromEncode(s.encode, dimNames, 'x') ?? 0;
            const yIdx = getIndexFromEncode(s.encode, dimNames, 'y') ?? 1;

            const xHash = getHashFromEncode(s, 'x');
            const yHash = getHashFromEncode(s, 'y');

            const data = rows.map((row, r) => {
                const catHash = isHorizontal ? yHash : xHash;
                const valHash = isHorizontal ? xHash : yHash;

                const cat = catHash ? row[catHash] : undefined;
                const raw = valHash ? row[valHash] : undefined;
                let v: number | null = null;
                if (typeof raw === 'number') {
                    v = raw;
                } else if (Number.isFinite(Number(raw))) {
                    v = Number(raw);
                }


                const value: AnyType[] = [];
                if (isHorizontal) {
                    value[xIdx] = v;
                    value[yIdx] = cat;
                } else {
                    value[xIdx] = cat;
                    value[yIdx] = v;
                }

                if (v == null) return { value };

                const isTopPos = v > 0 && topPosAt[r] === gi;
                const isTopNeg = v < 0 && topNegAt[r] === gi;
                if (!isTopPos && !isTopNeg) return { value };

                let borderRadius: number | number[] = 0;
                if (isHorizontal) {
                    borderRadius = isTopPos
                        ? [0, radius, radius, 0]
                        : [radius, 0, 0, radius];
                } else {
                    borderRadius = isTopPos
                        ? [radius, radius, 0, 0]
                        : [0, 0, radius, radius];
                }

                return {
                    value,
                    itemStyle: { ...(s.itemStyle || {}), borderRadius },
                };
            });

            out[outIdx] = { ...out[outIdx], data };
        });
    });

    return out;
};
