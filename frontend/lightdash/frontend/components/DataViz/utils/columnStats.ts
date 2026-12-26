// @ts-nocheck
import { type RawResultRow } from '@lightdash/common';

export type ColumnStats = {
    min: number;
    max: number;
};

export type ColumnStatsMap = Record<string, ColumnStats>;





export function calculateColumnStats(
    rows: RawResultRow[],
    columnReferences: string[],
): ColumnStatsMap {
    const stats: ColumnStatsMap = {};

    if (rows.length === 0) return stats;


    columnReferences.forEach((colRef) => {

        stats[colRef] = { min: Infinity, max: -Infinity };
    });


    rows.forEach((row) => {
        columnReferences.forEach((colRef) => {
            const value = Number(row[colRef]);
            if (!Number.isNaN(value) && stats[colRef]) {
                if (value < stats[colRef].min) {
                    stats[colRef].min = value;
                }
                if (value > stats[colRef].max) {
                    stats[colRef].max = value;
                }
            }
        });
    });

    return stats;
}
