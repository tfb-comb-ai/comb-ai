// @ts-nocheck









export type UpstreamFieldChangeKind = 'added' | 'removed' | 'label_changed';

export type UpstreamFieldDiff = {
    change: UpstreamFieldChangeKind;
    exploreName: string;
    tableName: string;
    fieldName: string;
    fieldType: string | null;
    upstreamLabel: string | null;
    previewLabel: string | null;
};

export type ApiUpstreamDiffResults = {
    upstreamProjectUuid: string;
    fields: UpstreamFieldDiff[];
};

export type ApiUpstreamDiffResponse = {
    status: 'ok';
    results: ApiUpstreamDiffResults;
};
