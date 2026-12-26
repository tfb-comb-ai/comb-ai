// @ts-nocheck
import { FieldType, type PivotData } from '@lightdash/common';

export type RowSpanMerge = {
    isBlockStart: boolean;
    rowSpan: number;
};








export const getGroupedDimColumnIds = (
    indexValueTypes: PivotData['indexValueTypes'],
    columnOrder: string[],
): string[] => {
    const indexDimIds = new Set(
        indexValueTypes
            .filter((valueType) => valueType.type === FieldType.DIMENSION)
            .map((valueType) => valueType.fieldId),
    );
    return columnOrder
        .filter((columnId) => indexDimIds.has(columnId))
        .slice(0, -1);
};

















export const getRowSpanMerges = (
    rowCount: number,
    columnIds: string[],
    getRawValue: (rowIndex: number, columnId: string) => unknown,
): Map<string, RowSpanMerge[]> => {
    const result = new Map<string, RowSpanMerge[]>();

    columnIds.forEach((columnId, columnIndex) => {
        const prefix = columnIds.slice(0, columnIndex + 1);
        const spans: RowSpanMerge[] = new Array<RowSpanMerge>(rowCount);
        let blockStartRow = 0;

        for (let row = 0; row < rowCount; row += 1) {
            const startsNewBlock =
                row === 0 ||
                prefix.some(
                    (id) => getRawValue(row, id) !== getRawValue(row - 1, id),
                );

            if (startsNewBlock) {
                blockStartRow = row;
                spans[row] = { isBlockStart: true, rowSpan: 1 };
            } else {
                spans[blockStartRow].rowSpan += 1;
                spans[row] = { isBlockStart: false, rowSpan: 0 };
            }
        }

        result.set(columnId, spans);
    });

    return result;
};
