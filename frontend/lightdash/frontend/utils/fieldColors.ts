// @ts-nocheck
import {
    isAdditionalMetric,
    isCustomDimension,
    isDimension,
    isMetric,
    isTableCalculation,
    type AdditionalMetric,
    type Item,
} from '@lightdash/common';
import { LD_FIELD_COLORS, type LightdashFieldColors } from '../theme';













export const getFieldColors = (
    field: Item | AdditionalMetric,
): LightdashFieldColors => {
    if (isCustomDimension(field) || isDimension(field))
        return LD_FIELD_COLORS.dimension;
    if (isAdditionalMetric(field)) return LD_FIELD_COLORS.metric;
    if (isTableCalculation(field)) return LD_FIELD_COLORS.calculation;
    if (isMetric(field)) return LD_FIELD_COLORS.metric;

    return LD_FIELD_COLORS.DEFAULT;
};




export const getFieldColor = (
    field: Item | AdditionalMetric,
): LightdashFieldColors['color'] => getFieldColors(field).color;
