// @ts-nocheck
import { type MetricQueryResponse } from './metricQuery';
import { type ParametersValuesMap } from './parameters';
import { type PivotConfig } from './pivot';
import { type TraceTaskBase } from './scheduler';

export type ApiGdriveAccessTokenResponse = {
    status: 'ok';
    results: string;
};

export type CustomLabel = {
    [key: string]: string;
};

export type UploadMetricGsheet = {
    projectUuid: string;
    exploreId: string;
    metricQuery: MetricQueryResponse;
    showTableNames: boolean;
    columnOrder: string[];
    customLabels?: CustomLabel;
    hiddenFields?: string[];
    pivotConfig?: PivotConfig;
    parameters?: ParametersValuesMap;
};

export type GsheetColumnType =
    | 'string'
    | 'number'
    | 'date'
    | 'timestamp'
    | 'boolean';

export type GsheetColumn = {
    key: string;
    label?: string;
    type?: GsheetColumnType;
};

export type GsheetRow = Record<string, string | number | boolean | null>;

export type UploadGsheetFromRows = {
    projectUuid: string;
    title: string;
    columns: GsheetColumn[];
    rows: GsheetRow[];
};

export type UploadMetricGsheetPayload = TraceTaskBase &
    UploadMetricGsheet & {
        source: 'metricQuery';
    };

export type UploadGsheetFromRowsPayload = TraceTaskBase &
    UploadGsheetFromRows & {
        source: 'rows';
    };

export type UploadGsheetPayload =
    | UploadMetricGsheetPayload
    | UploadGsheetFromRowsPayload;


export const UPLOAD_GSHEET_FROM_ROWS_MAX_BYTES = 25 * 1024 * 1024;


export const UPLOAD_GSHEET_FROM_ROWS_MAX_ROWS = 100_000;
