// @ts-nocheck
import { isCustomDimension, isDimension } from '@lightdash/common';
import { type TableColumn, type TableHeader } from './types';









export const getGroupedDimensionColumnIds = (
    columns: Array<TableColumn | TableHeader>,
    columnOrder: string[],
): string[] => {
    const dimensionColumnIds = new Set(
        columns
            .filter((col) => {
                const item = col.meta?.item;
                return !!item && (isDimension(item) || isCustomDimension(item));
            })
            .map((col) => col.id)
            .filter((id): id is string => !!id),
    );

    return columnOrder
        .filter((columnId) => dimensionColumnIds.has(columnId))
        .slice(0, -1);
};
