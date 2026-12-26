// @ts-nocheck
import { type SortField } from '@lightdash/common';

export type PivotSortIdentity = {
    fieldId: string;
    pivotValues?: SortField['pivotValues'];
};




export const normalizePivotValues = (
    pin: { reference: string; value: unknown }[],
): NonNullable<SortField['pivotValues']> =>
    pin.map((pv) => ({
        reference: pv.reference,
        value:
            pv.value === null ||
            typeof pv.value === 'number' ||
            typeof pv.value === 'string' ||
            typeof pv.value === 'boolean'
                ? (pv.value as string | number | boolean | null)
                : String(pv.value),
    }));

export const pivotValuesEqual = (
    a: SortField['pivotValues'],
    b: SortField['pivotValues'],
): boolean => {
    const left = a ?? [];
    const right = b ?? [];
    if (left.length !== right.length) return false;
    const lookup = new Map(left.map((p) => [p.reference, p.value]));
    return right.every(
        (p) => lookup.has(p.reference) && lookup.get(p.reference) === p.value,
    );
};


export const matchesIdentity = (
    candidate: SortField,
    target: PivotSortIdentity,
): boolean =>
    candidate.fieldId === target.fieldId &&
    pivotValuesEqual(candidate.pivotValues, target.pivotValues);


export const serializeIdentity = (identity: PivotSortIdentity): string => {
    if (!identity.pivotValues?.length) return identity.fieldId;
    const pinKey = identity.pivotValues
        .map((pv) => `${pv.reference}=${String(pv.value)}`)
        .join('|');
    return `${identity.fieldId}::${pinKey}`;
};
