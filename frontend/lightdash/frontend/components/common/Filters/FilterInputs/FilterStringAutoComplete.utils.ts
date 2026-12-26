// @ts-nocheck
export const INLINE_RENDER_LIMIT = 50;
export const SUMMARY_MODE_THRESHOLD = 500;
export const MORE_VALUES_TOKEN = '__lightdash_more_values__';





export const NULL_VALUE_TOKEN = '__lightdash_null_value__';
export const NULL_VALUE_LABEL = '(null)';






export const computeDisplayValues = (
    values: string[],
    singleValue?: boolean,
): string[] => {
    if (singleValue) return values;
    const hiddenCount = Math.max(values.length - INLINE_RENDER_LIMIT, 0);
    if (hiddenCount <= 0) return values;
    return [...values.slice(0, INLINE_RENDER_LIMIT), MORE_VALUES_TOKEN];
};




export const computeHiddenCount = (values: string[]): number =>
    Math.max(values.length - INLINE_RENDER_LIMIT, 0);















export const mergeWithHiddenValues = (
    updatedValues: string[],
    displayValues: string[],
    allValues: string[],
): string[] => {
    const hiddenCount = computeHiddenCount(allValues);


    const cleaned = updatedValues.filter((v) => v !== MORE_VALUES_TOKEN);


    if (hiddenCount <= 0) {
        return cleaned;
    }


    const hiddenValues = allValues.slice(INLINE_RENDER_LIMIT);


    const displayedWithoutToken = displayValues.filter(
        (v) => v !== MORE_VALUES_TOKEN,
    );
    const removedFromDisplayed = displayedWithoutToken.filter(
        (v) => !cleaned.includes(v),
    );


    const finalHidden = hiddenValues.filter(
        (v) => !removedFromDisplayed.includes(v),
    );


    return [...cleaned, ...finalHidden];
};





export const isValueSelected = (
    itemValue: string,
    allValues: string[],
): boolean => {
    if (itemValue === MORE_VALUES_TOKEN) return false;
    return allValues.includes(itemValue);
};





export const wasTokenRemoved = (
    displayValues: string[],
    updatedValues: string[],
    hiddenCount: number,
): boolean => {
    const hadToken = displayValues.includes(MORE_VALUES_TOKEN);
    const hasToken = updatedValues.includes(MORE_VALUES_TOKEN);
    return hadToken && !hasToken && hiddenCount > 0;
};
