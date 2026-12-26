// @ts-nocheck
import { type MergeQuery } from '@lightdash/common';










export type MergeChangeSinceRun = 'none' | 'join' | 'sources';

const stable = (value: unknown) => JSON.stringify(value);

export const getMergeChangeSinceRun = (
    ran: MergeQuery,
    wanted: MergeQuery,
): MergeChangeSinceRun => {
    if (stable(ran.sources) !== stable(wanted.sources)) return 'sources';
    const joinOf = ({
        joinKey,
        joinType,
        limit,
        tableCalculations,
    }: MergeQuery) => stable({ joinKey, joinType, limit, tableCalculations });
    return joinOf(ran) === joinOf(wanted) ? 'none' : 'join';
};
