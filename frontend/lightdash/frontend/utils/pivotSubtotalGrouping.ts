// @ts-nocheck









export const isFieldSubtotalGroupingLevel = (
    fieldId: string,
    rowDims: string[],
    showSubtotals: boolean,
): boolean => {
    if (!showSubtotals) return false;
    const index = rowDims.indexOf(fieldId);
    return index !== -1 && index < rowDims.length - 1;
};





export const getRowDims = (
    dimensions: string[],
    pivotedDims: string[] | undefined,
): string[] => {
    const pivotSet = new Set(pivotedDims ?? []);
    return dimensions.filter((d) => !pivotSet.has(d));
};
