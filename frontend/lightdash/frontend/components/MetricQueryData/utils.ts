// @ts-nocheck
import {
    formatItemValue,
    getItemId,
    getPivotValueColumnName,
    hashFieldReference,
    isDimension,
    VizAggregationOptions,
    type EChartsSeries,
    type ItemsMap,
    type ResultValue,
} from '@lightdash/common';
import { type EchartsSeriesClickEvent } from '../SimpleChart';
import { type UnderlyingDataConfig } from './types';







const extractFieldValuesFromClickEvent = (
    e: EchartsSeriesClickEvent,
): Record<string, ResultValue> => {

    if (Array.isArray(e.value) && e.dimensionNames) {
        const valueArray = e.value as unknown[];
        const fieldValues: Record<string, ResultValue> = {};
        e.dimensionNames.forEach((dimName, index) => {
            if (dimName && index < valueArray.length) {
                const val = valueArray[index];


                if (val === undefined) return;
                const raw = val === '∅' ? null : val;
                fieldValues[dimName] = { raw, formatted: String(val ?? '') };
            }
        });




        if (e.datasetRow) {
            Object.entries(e.datasetRow).forEach(([key, val]) => {
                if (fieldValues[key] !== undefined || val === undefined) return;
                const raw = val === '∅' ? null : val;
                fieldValues[key] = { raw, formatted: String(val ?? '') };
            });
        }
        return fieldValues;
    }

    return Object.entries(e.data).reduce<Record<string, ResultValue>>(
        (acc, [key, val]) => {
            const raw = val === '∅' ? null : val;
            return { ...acc, [key]: { raw, formatted: val } };
        },
        {},
    );
};





const getPivotColumnNames = (pivotReference: {
    field: string;
    pivotValues?: { field: string; value: unknown }[];
}): string[] => {
    const names: string[] = [];


    names.push(hashFieldReference(pivotReference));





    if (pivotReference.pivotValues && pivotReference.pivotValues.length > 0) {
        names.push(
            getPivotValueColumnName(
                pivotReference.field,
                VizAggregationOptions.ANY,
                [pivotReference.pivotValues[0].value],
            ),
        );
    }

    return names;
};

export const getDataFromChartClick = (
    e: EchartsSeriesClickEvent,
    itemsMap: ItemsMap,
    series: EChartsSeries[],
): UnderlyingDataConfig => {
    const pivotReference = series[e.seriesIndex]?.pivotReference;
    const selectedFields = Object.values(itemsMap).filter((item) => {
        if (
            !isDimension(item) &&
            pivotReference &&
            pivotReference.field === getItemId(item)
        ) {

            const possibleNames = getPivotColumnNames(pivotReference);
            return possibleNames.some((name) =>
                e.dimensionNames.includes(name),
            );
        }
        return e.dimensionNames.includes(getItemId(item));
    });
    const selectedMetricsAndTableCalculations = selectedFields.filter(
        (item) => !isDimension(item),
    );

    let selectedField: ItemsMap[string] | undefined = undefined;
    if (selectedMetricsAndTableCalculations.length > 0) {
        selectedField = selectedMetricsAndTableCalculations[0];
    } else if (selectedFields.length > 0) {
        selectedField = selectedFields[0];
    }

    const fieldValues = extractFieldValuesFromClickEvent(e);



    let selectedValue: unknown;
    if (selectedField && pivotReference) {
        const possibleNames = getPivotColumnNames(pivotReference);
        const matchingName = possibleNames.find((name) => fieldValues[name]);
        if (matchingName) {
            selectedValue = fieldValues[matchingName]?.raw;

            const hashKey = hashFieldReference(pivotReference);
            if (!fieldValues[hashKey] && fieldValues[matchingName]) {
                fieldValues[hashKey] = fieldValues[matchingName];
            }
        }
    } else if (selectedField) {
        selectedValue = fieldValues[getItemId(selectedField)]?.raw;
    }

    return {
        item: selectedField,
        value: {
            raw: selectedValue,
            formatted: formatItemValue(selectedField, selectedValue),
        },
        fieldValues,
        pivotReference,
    };
};
