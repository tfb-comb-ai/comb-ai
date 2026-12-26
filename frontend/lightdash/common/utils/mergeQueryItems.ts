// @ts-nocheck
import { type ItemsMap } from '../types/field';
import {
    type MergeFieldOrigin,
    type MergeFieldOrigins,
} from '../types/mergeQuery';
import { getItemId } from './item';


export type MergeItemEntry = {

    column: string;
    item: ItemsMap[string];
    origin: MergeFieldOrigin;
};









export const buildMergeItems = (
    entries: MergeItemEntry[],
): {
    itemsMap: ItemsMap;
    fieldOrigins: MergeFieldOrigins;
    fieldIdByColumn: Record<string, string>;
} => {
    const itemsMap: ItemsMap = {};
    const fieldOrigins: MergeFieldOrigins = {};
    const fieldIdByColumn: Record<string, string> = {};

    entries.forEach(({ column, item, origin }) => {
        const fieldId = getItemId(item);
        if (itemsMap[fieldId] !== undefined) {
            throw new Error(
                `Two merged columns resolve to the field id "${fieldId}". One would replace the other and its column would vanish from the result.`,
            );
        }
        itemsMap[fieldId] = item;
        fieldOrigins[fieldId] = origin;
        fieldIdByColumn[column] = fieldId;
    });

    return { itemsMap, fieldOrigins, fieldIdByColumn };
};
