// @ts-nocheck
import { type RawResultRow } from '@lightdash/common';






export const formatRowValueFromWarehouse = (value: RawResultRow[string]) => {
    if (value === null) return '∅';
    if (value === undefined) return '-';
    if (value instanceof Date) return value.toISOString();
    return `${value}`;
};
