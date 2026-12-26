// @ts-nocheck















export const NULL_PIVOT_KEY = '<null>';





export const getPivotValueColumnBaseName = (
    reference: string,
    aggregation: string,
): string => `${reference}_${aggregation}`;





export const getPivotValueColumnName = (
    reference: string,
    aggregation: string,
    pivotValues: readonly unknown[],
): string => {
    const baseName = getPivotValueColumnBaseName(reference, aggregation);
    const valueSuffix = pivotValues
        .map((value) =>
            value === null || value === undefined ? NULL_PIVOT_KEY : value,
        )
        .join('_');


    return valueSuffix ? `${baseName}_${valueSuffix}` : baseName;
};
