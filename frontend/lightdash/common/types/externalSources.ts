// @ts-nocheck
import { type ResultColumns } from './results';


export enum ExternalSourceType {
    CSV = 'csv',
    GOOGLE_SHEETS = 'google_sheets',
}

export enum ExternalSourceStatus {

    STAGED = 'staged',

    SYNCING = 'syncing',
    READY = 'ready',
    ERROR = 'error',
}


export enum ExternalSourceScope {
    CATALOG = 'catalog',
    ATTACHMENT = 'attachment',
}

export type ExternalSourceCsvConnection = {
    type: ExternalSourceType.CSV;
    originalFilename: string;
};

export type ExternalSourceGoogleSheetsConnection = {
    type: ExternalSourceType.GOOGLE_SHEETS;
    spreadsheetId: string;
    tabName: string | null;
};

export type ExternalSourceConnection =
    | ExternalSourceCsvConnection
    | ExternalSourceGoogleSheetsConnection;

export type ExternalSourceTable = {
    tableUuid: string;
    sourceUuid: string;
    name: string;
    label: string;
    columns: ResultColumns | null;
    rowCount: number | null;
    totalBytes: number | null;
    version: number;
    lastIngestedAt: Date | null;
};

export type ExternalSource = {
    sourceUuid: string;
    projectUuid: string;
    type: ExternalSourceType;
    scope: ExternalSourceScope;
    name: string;
    connection: ExternalSourceConnection;
    status: ExternalSourceStatus;
    errorMessage: string | null;
    createdByUserUuid: string | null;
    lastRefreshedAt: Date | null;
    tables: ExternalSourceTable[];
};

export const getExternalSourceDisplayName = (
    source: Pick<ExternalSource, 'connection' | 'name'>,
): string =>
    source.connection.type === ExternalSourceType.CSV
        ? source.connection.originalFilename
        : source.name;






export type ExternalSourceRef = {
    sourceUuid: string;
    tableUuid: string;
    sourceType: ExternalSourceType;
};

export type StagedExternalSourceUpload = {
    sourceUuid: string;
    inferredColumns: ResultColumns;
    sampleRows: Record<string, unknown>[];
    rowCountEstimate: number | null;
};

export type CreateExternalSourceTablePayload = {

    tableName?: string;
    label?: string;
};


export type UpdateExternalSourcePayload = {
    label: string;
};

export type CreateGoogleSheetsSourcePayload = {
    url: string;
    tableName: string;
    label?: string;

    tabName?: string;
};

export const parseGoogleSheetsSpreadsheetId = (
    url: string,
): string | undefined => url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)?.[1];

export type ExternalSourceTablePreview = {
    columns: ResultColumns;
    sampleRows: Record<string, unknown>[];
};

export const MAX_EXTERNAL_SOURCE_FILE_BYTES = 100 * 1024 * 1024;

export type ApiExternalSourceResponse = {
    status: 'ok';
    results: ExternalSource;
};

export type ApiExternalSourcesResponse = {
    status: 'ok';
    results: ExternalSource[];
};

export type ApiStagedExternalSourceUploadResponse = {
    status: 'ok';
    results: StagedExternalSourceUpload;
};

export type ApiExternalSourceTablePreviewResponse = {
    status: 'ok';
    results: ExternalSourceTablePreview;
};
