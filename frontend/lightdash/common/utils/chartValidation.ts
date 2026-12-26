// @ts-nocheck
import { flattenFilterGroup, type FilterGroup } from '../types/filter';
import {
    ChartType,
    type CartesianChart,
    type ChartConfig,
} from '../types/savedCharts';




export type UnusedDimensionsInput = {

    chartType: ChartType;

    chartConfig: ChartConfig['config'] | undefined;

    pivotDimensions: string[];

    queryDimensions: string[];
};














export function getUnusedDimensions(input: UnusedDimensionsInput): {
    unusedDimensions: string[];
} {
    const { chartType, chartConfig, pivotDimensions, queryDimensions } = input;

    if (chartType !== ChartType.CARTESIAN) {
        return { unusedDimensions: [] };
    }

    if (queryDimensions.length === 0) {
        return { unusedDimensions: [] };
    }

    const usedDimensions = new Set<string>();



    const cartesianConfig = chartConfig as CartesianChart | undefined;
    const layout = cartesianConfig?.layout;


    if (layout?.xField && queryDimensions.includes(layout.xField)) {
        usedDimensions.add(layout.xField);
    }


    if (layout?.yField) {
        for (const field of layout.yField) {
            if (queryDimensions.includes(field)) {
                usedDimensions.add(field);
            }
        }
    }


    for (const pivotDim of pivotDimensions) {
        usedDimensions.add(pivotDim);
    }


    const unusedDimensions = queryDimensions.filter(
        (dim) => !usedDimensions.has(dim),
    );

    return { unusedDimensions };
}





export function hasUnusedDimensions(input: UnusedDimensionsInput): boolean {
    return getUnusedDimensions(input).unusedDimensions.length > 0;
}




export type UnusedTableCalculationsInput = {

    chartType: ChartType;

    chartConfig: ChartConfig['config'] | undefined;

    queryTableCalculations: string[];

    tableCalculationFilters?: FilterGroup;
};














export function getUnusedTableCalculations(
    input: UnusedTableCalculationsInput,
): {
    unusedTableCalculations: string[];
} {
    const {
        chartType,
        chartConfig,
        queryTableCalculations,
        tableCalculationFilters,
    } = input;

    if (chartType !== ChartType.CARTESIAN) {
        return { unusedTableCalculations: [] };
    }

    if (queryTableCalculations.length === 0) {
        return { unusedTableCalculations: [] };
    }

    const usedTableCalculations = new Set<string>();


    const cartesianConfig = chartConfig as CartesianChart | undefined;
    const layout = cartesianConfig?.layout;


    if (layout?.xField && queryTableCalculations.includes(layout.xField)) {
        usedTableCalculations.add(layout.xField);
    }


    if (layout?.yField) {
        for (const field of layout.yField) {
            if (queryTableCalculations.includes(field)) {
                usedTableCalculations.add(field);
            }
        }
    }

    const tableCalculationFilterRules = tableCalculationFilters
        ? flattenFilterGroup(tableCalculationFilters)
        : [];
    for (const filter of tableCalculationFilterRules) {
        const fieldId = filter.target?.fieldId;
        if (fieldId && queryTableCalculations.includes(fieldId)) {
            usedTableCalculations.add(fieldId);
        }
    }


    const unusedTableCalculations = queryTableCalculations.filter(
        (tc) => !usedTableCalculations.has(tc),
    );

    return { unusedTableCalculations };
}





export function hasUnusedTableCalculations(
    input: UnusedTableCalculationsInput,
): boolean {
    return getUnusedTableCalculations(input).unusedTableCalculations.length > 0;
}
