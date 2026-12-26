// @ts-nocheck
import {
    isCustomDimension,
    isDimension,
    isNumericItem,
    type AdditionalMetric,
    type CustomDimension,
    type Field,
    type TableCalculation,
} from '@lightdash/common';



export const canHaveWarehouseTotal = (
    item:
        | Field
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | undefined,
): boolean =>
    isNumericItem(item) && !isDimension(item) && !isCustomDimension(item);
