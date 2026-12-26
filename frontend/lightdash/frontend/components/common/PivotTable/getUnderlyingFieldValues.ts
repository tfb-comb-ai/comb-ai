// @ts-nocheck
import {
    type PivotData,
    type ResultRow,
    type ResultValue,
} from '@lightdash/common';







export type PivotUnderlyingCell = {

    type: string | undefined;

    id: string | undefined;

    value: ResultRow[string] | undefined;

    headerInfo: Record<string, ResultValue> | undefined;
};











export const collectPivotUnderlyingValues = ({
    cells,
    clickedColIndex,
    clickedItemId,
    clickedValue,
    labelFieldId,
    hiddenIndexCells,
}: {
    cells: PivotUnderlyingCell[];
    clickedColIndex: number;
    clickedItemId: string | undefined;
    clickedValue: ResultValue | undefined;
    labelFieldId: string | undefined;
    hiddenIndexCells: PivotData['indexValues'][number];
}): Record<string, ResultValue> => {
    let underlyingValues: Record<string, ResultValue> =
        clickedItemId && clickedValue ? { [clickedItemId]: clickedValue } : {};

    cells.forEach((cell, cellIndex) => {
        if (cell.type === 'indexValue') {
            if (cell.id && cell.value) {
                underlyingValues[cell.id] = cell.value.value;
            }
        } else if (cell.type === 'label') {


            if (labelFieldId && clickedValue) {
                underlyingValues[labelFieldId] = clickedValue;
            }
        } else if (clickedColIndex === cellIndex && cell.headerInfo) {
            underlyingValues = { ...underlyingValues, ...cell.headerInfo };
        }
    });



    hiddenIndexCells.forEach((cell) => {
        if (cell.type === 'value') {
            underlyingValues[cell.fieldId] = cell.value;
        }
    });

    return underlyingValues;
};
