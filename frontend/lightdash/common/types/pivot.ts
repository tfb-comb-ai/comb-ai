// @ts-nocheck
import type { PivotIndexColum } from '../visualizations/types';
import { type FieldType } from './field';
import { type ResultRow, type ResultValue } from './results';
import type { GroupByColumn, SortBy, ValuesColumn } from './sqlRunner';

export type PivotConfig = {
    pivotDimensions: string[];
    metricsAsRows: boolean;

    rowFieldIds?: string[];
    columnOrder?: string[];
    hiddenMetricFieldIds?: string[];
    visibleMetricFieldIds?: string[];
    columnTotals?: boolean;
    rowTotals?: boolean;







    hiddenDimensionFieldIds?: string[];
};


export type PivotConfiguration = {
    indexColumn: PivotIndexColum | PivotIndexColum[] | undefined;
    valuesColumns: ValuesColumn[];
    groupByColumns: GroupByColumn[] | undefined;
    sortBy: SortBy | undefined;






    metricsAsRows?: boolean;





    sortOnlyColumns?: ValuesColumn[];







    sortOnlyDimensions?: GroupByColumn[];










    passthroughDimensions?: GroupByColumn[];










    pivotColumnsOrder?: GroupByColumn[];
};

type Field =
    | { type: FieldType.METRIC; fieldId?: string }
    | { type: FieldType.DIMENSION; fieldId: string };

type FieldValue =
    | { type: 'value'; fieldId: string; value: ResultValue; colSpan: number }
    | { type: 'label'; fieldId: string };

type TitleField = null | {
    fieldId: string;
    direction: 'index' | 'header';
};

export type TotalField = null | {
    fieldId?: string;
};

type TotalValue = null | number;


export type PivotRowTotalsByIndex = Record<string, Record<string, number>>;

export type GroupedPivotRowSubtotals = Record<string, PivotRowTotalsByIndex>;

type DataValue = null | ResultValue;

export type PivotColumn = {
    fieldId: string;
    baseId: string | undefined;
    underlyingId: string | undefined;
    columnType: string | undefined;
};

export type PivotData = {
    headerValueTypes: Field[];
    headerValues: FieldValue[][];

    indexValueTypes: Field[];
    indexValues: FieldValue[][];

    dataColumnCount: number;
    dataValues: DataValue[][];

    titleFields: TitleField[][];

    rowTotalFields?: TotalField[][];
    columnTotalFields?: TotalField[][];

    rowTotals?: TotalValue[][];
    columnTotals?: TotalValue[][];
    grandTotals?: TotalValue[];
    cellsCount: number;
    rowsCount: number;
    pivotConfig: PivotConfig;

    retrofitData: {
        allCombinedData: ResultRow[];
        pivotColumnInfo: PivotColumn[];
    };






    hiddenContextValues?: Record<string, Record<string, ResultValue>>;







    hiddenIndexValues?: FieldValue[][];
    groupedSubtotals?: Record<string, Record<string, number>[]>;
    groupedRowSubtotals?: GroupedPivotRowSubtotals;
};
