// @ts-nocheck
import {
    type PivotData,
    type ResultRow,
    type ResultValue,
} from '@lightdash/common';
import isEqual from 'lodash/isEqual';






export type PivotRowContextCell = {

    type: string | undefined;

    itemId: string | undefined;

    value: ResultRow[string] | undefined;

    headerInfo: Record<string, ResultValue> | undefined;
};


const isRowDimCell = (cell: PivotRowContextCell) =>
    cell.type === 'indexValue' || cell.type === 'passthrough';

const isDataCell = (cell: PivotRowContextCell | undefined) =>
    cell !== undefined &&
    !isRowDimCell(cell) &&
    cell.type !== 'label' &&
    cell.type !== 'rowTotal';








export const collectPivotBodyRowValues = ({
    cells,
    clickedColIndex,
    labelFieldId,
    hiddenIndexCells,
    metricsAsRows,
}: {
    cells: PivotRowContextCell[];
    clickedColIndex: number;

    labelFieldId: string | undefined;
    hiddenIndexCells: PivotData['indexValues'][number];
    metricsAsRows: boolean;
}): Record<string, ResultValue> => {
    const clickedCell = cells[clickedColIndex];
    const clickedHeaderInfo = clickedCell?.headerInfo;
    const clickedValue = clickedCell?.value?.value;
    const values: Record<string, ResultValue> = {};

    cells.forEach((cell) => {
        if (isRowDimCell(cell)) {
            if (cell.itemId && cell.value?.value) {
                values[cell.itemId] = cell.value.value;
            }
        } else if (
            !metricsAsRows &&
            isDataCell(cell) &&
            cell.itemId &&
            cell.value?.value &&
            clickedHeaderInfo &&
            isEqual(cell.headerInfo, clickedHeaderInfo)
        ) {
            values[cell.itemId] = cell.value.value;
        }
    });

    hiddenIndexCells.forEach((cell) => {
        if (cell.type === 'value') {
            values[cell.fieldId] = cell.value;
        }
    });

    if (isDataCell(clickedCell) && clickedHeaderInfo) {
        Object.assign(values, clickedHeaderInfo);
    }



    const clickedFieldId =
        metricsAsRows && isDataCell(clickedCell)
            ? labelFieldId
            : clickedCell?.itemId;
    if (clickedFieldId && clickedValue) {
        values[clickedFieldId] = clickedValue;
    }

    return values;
};






export const collectPivotHeaderRowValues = (
    headerValues: PivotData['headerValues'],
    headerRowIndex: number,
    headerColIndex: number,
): Record<string, ResultValue> =>
    headerValues
        .slice(0, headerRowIndex + 1)
        .reduce<Record<string, ResultValue>>((acc, headerRow) => {
            const cell = headerRow[headerColIndex];
            if (cell?.type === 'value') {
                acc[cell.fieldId] = cell.value;
            }
            return acc;
        }, {});
