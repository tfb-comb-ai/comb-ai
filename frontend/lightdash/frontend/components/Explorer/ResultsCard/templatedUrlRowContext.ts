// @ts-nocheck
import {
    getItemId,
    isField,
    type ItemsMap,
    type ResultValue,
} from '@lightdash/common';


export type TemplatedUrlRow = Record<string, Record<string, ResultValue>>;

export type TemplatedUrlRowContext = {

    itemIdsInRow: string[];
    row: TemplatedUrlRow;
};

export type GetTemplatedUrlItem = (
    fieldId: string,
) => ItemsMap[string] | undefined;





export const buildTemplatedUrlRowContext = (
    fieldValues: Record<string, ResultValue | undefined>,
    getItem: GetTemplatedUrlItem,
): TemplatedUrlRowContext => {
    const itemIdsInRow: string[] = [];
    const row: TemplatedUrlRow = {};
    Object.entries(fieldValues).forEach(([fieldId, value]) => {
        const item = getItem(fieldId);
        if (!item || !isField(item) || !value) return;
        itemIdsInRow.push(getItemId(item));
        row[item.table] = row[item.table] || {};
        row[item.table][item.name] = value;
    });
    return { itemIdsInRow, row };
};
