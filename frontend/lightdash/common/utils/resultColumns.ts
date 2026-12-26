// @ts-nocheck
import { isValidFormat } from 'numfmt';
import {
    friendlyName,
    isDimension,
    isTableCalculation,
    type Item,
} from '../types/field';
import { type ParametersValuesMap } from '../types/parameters';
import { type ResultColumn } from '../types/results';
import { TimeFrames } from '../types/timeFrames';
import { evaluateConditionalFormatExpression } from './conditionalFormatExpressions';
import {
    formatExpressionHasParameters,
    getCustomFormat,
    getEffectiveSeparator,
    getFormatExpression,
    hasValidFormatExpression,
    shouldShiftItemTimezone,
} from './formatting';
import { getItemId, getItemLabel } from './item';

type ResultColumnMetadata = Omit<ResultColumn, 'reference' | 'type'>;









export function getResultColumnMetadataFromItem(
    item: Item | undefined,
    fieldId: string,
    parameters?: ParametersValuesMap | null,
): ResultColumnMetadata {
    if (!item || getItemId(item) !== fieldId) {
        return { label: friendlyName(fieldId) };
    }

    const metadata: ResultColumnMetadata = {
        label: getItemLabel(item),
    };



    if (!isTableCalculation(item)) {
        metadata.provenance = { fieldId };
    }

    if (shouldShiftItemTimezone(item)) {
        metadata.shiftsTimezone = true;
    }

    if (isDimension(item) && item.timeInterval) {
        metadata.timeInterval = item.timeInterval;




        if (item.timeInterval === TimeFrames.YEAR_NUM) {
            return metadata;
        }
    }






    if (
        hasValidFormatExpression(item) &&
        formatExpressionHasParameters(item.format)
    ) {
        const interpolated = parameters
            ? evaluateConditionalFormatExpression(item.format, parameters)
            : undefined;
        if (
            interpolated !== undefined &&
            !formatExpressionHasParameters(interpolated) &&
            isValidFormat(interpolated)
        ) {
            metadata.format = interpolated;
            const separator = getEffectiveSeparator(item);
            if (separator) {
                metadata.separator = separator;
            }
        }
        return metadata;
    }

    const format = getFormatExpression(item);
    if (format) {
        metadata.format = format;
        const separator = getEffectiveSeparator(item);
        if (separator) {
            metadata.separator = separator;
        }
        return metadata;
    }



    const customFormat = getCustomFormat(item);
    if (customFormat) {
        metadata.formatOptions = customFormat;
    }
    return metadata;
}
