// @ts-nocheck
import { type Column, type RowData } from '@tanstack/react-table';
import { type ContentTableColumnDef } from './types';

export const getLightdashColumnDef = <TData extends RowData>(
    column: Column<TData, unknown>,
) =>
    (
        column.columnDef.meta as
            | { lightdashColumnDef?: ContentTableColumnDef<TData> }
            | undefined
    )?.lightdashColumnDef;



export const getColumnHeaderLabel = <TData extends RowData>(
    column: Column<TData, unknown>,
): string => {
    const header = getLightdashColumnDef(column)?.header;
    return typeof header === 'string' ? header : column.id;
};
