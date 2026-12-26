// @ts-nocheck
import {
    isDimension,
    type EChartsSeries,
    type ItemsMap,
    type Series,
} from '@lightdash/common';
import { type SeriesLike } from './types';





export const isGroupedSeries = (series: SeriesLike) => {
    return (
        (series as EChartsSeries)?.pivotReference?.pivotValues != null ||
        (series as Series)?.encode.yRef.pivotValues != null
    );
};

export const calculateSeriesLikeIdentifier = (series: SeriesLike) => {
    const baseField =
        (series as EChartsSeries).pivotReference?.field ??
        (series as Series).encode.yRef?.field;

    const pivotValues = (
        (series as EChartsSeries)?.pivotReference?.pivotValues ??
        (series as Series)?.encode.yRef.pivotValues ??
        []
    ).map(({ value }) => `${value}`);

    const pivotValuesSubPath =
        pivotValues && pivotValues.length > 0
            ? `${pivotValues.join('.')}`
            : null;
















    const baseFieldPathParts = baseField.split('.');

    const baseFieldPath =
        pivotValuesSubPath && baseFieldPathParts.at(-1) === pivotValuesSubPath
            ? baseFieldPathParts.slice(0, -1).join('.')
            : baseField;

    const completeIdentifier = pivotValuesSubPath
        ? pivotValuesSubPath
        : baseFieldPath;

    return [
        `${baseFieldPath}${








            pivotValues.length === 1 ? '' : `${`_n${pivotValues.length}`}`
        }`,
        completeIdentifier,
    ];
};


export const calculateFallbackSeriesColors = (
    seriesList: SeriesLike[],
    colorPalette: string[],
): Record<string, string> => {
    const sortedSeriesIdentifiers = seriesList
        .map((series) => calculateSeriesLikeIdentifier(series).join('|'))
        .sort((a, b) => b.localeCompare(a));

    return Object.fromEntries(
        sortedSeriesIdentifiers.map((identifier, i) => [
            identifier,
            colorPalette[i % colorPalette.length],
        ]),
    );
};

export const getDimensionValueColor = (
    itemsMap: ItemsMap,
    fieldId: string,
    value: unknown,
): string | undefined => {
    const item = itemsMap[fieldId];
    if (!item || !isDimension(item) || typeof value !== 'string') {
        return undefined;
    }

    return item.colors?.[value];
};
