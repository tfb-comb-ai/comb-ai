// @ts-nocheck
import {
    buildWarehouseColumnTotals,
    buildWarehouseRowTotals,
    getSubtotalKey,
    isApiError,
    QueryHistoryStatus,
    type ApiError,
    type ApiExecuteAsyncMetricQueryResults,
    type ApiGetAsyncQueryResults,
    type CalculateTotalKind,
    type GroupedPivotRowSubtotals,
    type PivotRowTotalsByIndex,
    type RawResultRow,
    type ResultRow,
} from '@lightdash/common';
import { useQuery } from '@tanstack/react-query-v4';
import { lightdashApi } from '../api';
import useEmbed from '../ee/providers/Embed/useEmbed';
import { pollForResults } from '../features/queryRunner/executeQuery';
import { useProject } from './useProject';


const fetchAllResultRows = async (
    projectUuid: string,
    queryUuid: string,
): Promise<ResultRow[]> => {
    const rows: ResultRow[] = [];
    let page = 1;
    let totalPageCount = 1;
    do {
        const result = await lightdashApi<ApiGetAsyncQueryResults>({
            url: `/projects/${projectUuid}/query/${queryUuid}?page=${page}`,
            version: 'v2',
            method: 'GET',
            body: undefined,
        });
        if (result.status !== QueryHistoryStatus.READY) {
            throw new Error('Unexpected query status while reading results');
        }
        rows.push(...result.rows);
        totalPageCount = result.totalPageCount ?? 1;
        page += 1;
    } while (page <= totalPageCount);
    return rows;
};

type StartCalculateTotalArgs = {
    projectUuid: string;
    sourceQueryUuid: string;
    kind: CalculateTotalKind;
    subtotalDimensions?: string[];
    invalidateCache?: boolean;
};

const getMockTotalError = (kind: CalculateTotalKind) => {
    if (!(process.env.NODE_ENV !== "production")) return undefined;

    const mockedKinds = new URLSearchParams(window.location.search)
        .get('mockTotalErrors')
        ?.split(',');

    return mockedKinds?.includes('all') || mockedKinds?.includes(kind)
        ? new Error(`Mock ${kind} calculation error`)
        : undefined;
};




export const isTotalsNotSupportedError = (error: unknown): boolean =>
    isApiError(error) && error.error.name === 'NotSupportedError';


const startCalculateTotalQuery = async ({
    projectUuid,
    sourceQueryUuid,
    kind,
    subtotalDimensions,
    invalidateCache,
}: StartCalculateTotalArgs): Promise<ApiExecuteAsyncMetricQueryResults | null> => {
    const mockError = getMockTotalError(kind);
    if (mockError) return Promise.reject(mockError);

    try {
        return await lightdashApi<ApiExecuteAsyncMetricQueryResults>({
            url: `/projects/${projectUuid}/query/${sourceQueryUuid}/calculate-total`,
            version: 'v2',
            method: 'POST',
            body: JSON.stringify({
                kind,
                subtotalDimensions,
                invalidateCache,
            }),
        });
    } catch (error) {
        if (isTotalsNotSupportedError(error)) return null;
        throw error;
    }
};



export type AsyncTotalsMap = Record<string, number>;

const fetchTotals = async (
    args: Omit<StartCalculateTotalArgs, 'kind'> & {
        kind: Extract<CalculateTotalKind, 'columnTotal' | 'grandTotal'>;
    },
): Promise<AsyncTotalsMap> => {
    const started = await startCalculateTotalQuery(args);
    if (!started) return {};



    const query = await pollForResults(args.projectUuid, started.queryUuid);

    if (
        query.status === QueryHistoryStatus.ERROR ||
        query.status === QueryHistoryStatus.EXPIRED
    ) {
        throw new Error(query.error || 'Error computing totals');
    }
    if (query.status !== QueryHistoryStatus.READY) {
        throw new Error('Unexpected query status while polling totals');
    }



    return buildWarehouseColumnTotals(query.rows);
};







export const useColumnTotalsEnabledByDefault = (
    projectUuid: string | undefined,
): boolean => {
    const { embedToken } = useEmbed();
    const projectQuery = useProject(projectUuid, {
        enabled: !embedToken && !!projectUuid,

        onError: () => {},
    });
    if (embedToken) return true;
    if (projectQuery.isInitialLoading) return false;
    return projectQuery.data?.projectDefaults?.column_totals !== false;
};

const useAsyncCalculateSingleRowTotal = ({
    projectUuid,
    sourceQueryUuid,
    kind,
    enabled,
    invalidateCache,
}: {
    projectUuid: string | undefined;
    sourceQueryUuid: string | undefined;
    kind: Extract<CalculateTotalKind, 'columnTotal' | 'grandTotal'>;
    enabled: boolean;
    invalidateCache?: boolean;
}) =>
    useQuery<AsyncTotalsMap, ApiError>({
        queryKey: [
            'calculate_async_total',
            kind,
            projectUuid,
            sourceQueryUuid,
            invalidateCache,
        ],
        queryFn: () => {
            if (!projectUuid || !sourceQueryUuid) {
                return Promise.reject(
                    new Error(
                        'Missing projectUuid or sourceQueryUuid for async totals',
                    ),
                );
            }
            return fetchTotals({
                projectUuid,
                sourceQueryUuid,
                kind,
                invalidateCache,
            });
        },
        enabled: enabled && !!projectUuid && !!sourceQueryUuid,
        retry: false,
    });

export const useAsyncCalculateTotal = (
    args: Omit<Parameters<typeof useAsyncCalculateSingleRowTotal>[0], 'kind'>,
) => useAsyncCalculateSingleRowTotal({ ...args, kind: 'columnTotal' });

export const useAsyncCalculateGrandTotal = (
    args: Omit<Parameters<typeof useAsyncCalculateSingleRowTotal>[0], 'kind'>,
) => useAsyncCalculateSingleRowTotal({ ...args, kind: 'grandTotal' });





const fetchRowTotals = async (
    args: Omit<StartCalculateTotalArgs, 'kind'> & {
        indexFieldIds: string[];
    },
): Promise<PivotRowTotalsByIndex> => {
    const { projectUuid, sourceQueryUuid, indexFieldIds, invalidateCache } =
        args;
    const started = await startCalculateTotalQuery({
        projectUuid,
        sourceQueryUuid,
        kind: 'rowTotal',
        invalidateCache,
    });
    if (!started) return {};
    const { queryUuid } = started;

    const query = await pollForResults(projectUuid, queryUuid);

    if (
        query.status === QueryHistoryStatus.ERROR ||
        query.status === QueryHistoryStatus.EXPIRED
    ) {
        throw new Error(query.error || 'Error computing totals');
    }
    if (query.status !== QueryHistoryStatus.READY) {
        throw new Error('Unexpected query status while polling totals');
    }

    const rows = await fetchAllResultRows(projectUuid, queryUuid);

    return buildWarehouseRowTotals(rows, indexFieldIds);
};

export const useAsyncCalculateRowTotal = ({
    projectUuid,
    sourceQueryUuid,
    indexFieldIds,
    enabled,
    invalidateCache,
}: {
    projectUuid: string | undefined;
    sourceQueryUuid: string | undefined;
    indexFieldIds: string[];
    enabled: boolean;
    invalidateCache?: boolean;
}) =>
    useQuery<PivotRowTotalsByIndex, ApiError>({
        queryKey: [
            'calculate_async_row_total',
            projectUuid,
            sourceQueryUuid,
            indexFieldIds,
            invalidateCache,
        ],
        queryFn: () => {
            if (!projectUuid || !sourceQueryUuid) {
                return Promise.reject(
                    new Error(
                        'Missing projectUuid or sourceQueryUuid for async row totals',
                    ),
                );
            }
            return fetchRowTotals({
                projectUuid,
                sourceQueryUuid,
                indexFieldIds,
                invalidateCache,
            });
        },
        enabled: enabled && !!projectUuid && !!sourceQueryUuid,
        retry: false,
    });



export type GroupedSubtotals = Record<string, Record<string, number>[]>;




const getSubtotalDimensionGroups = (
    dimensions: string[],
    columnOrder: string[],
    pivotDimensions: string[],
): string[][] => {
    const ordered = [...dimensions].sort((a, b) => {
        const aIndex = columnOrder.indexOf(a);
        const bIndex = columnOrder.indexOf(b);
        if (aIndex === -1) return 1;
        if (bIndex === -1) return -1;
        return aIndex - bIndex;
    });
    const withoutPivot = ordered.filter((d) => !pivotDimensions.includes(d));
    const toSubtotal = withoutPivot.slice(0, -1);
    return toSubtotal.map((_, index) => toSubtotal.slice(0, index + 1));
};

const buildGroupedRowSubtotals = (
    entries: Array<[dimensions: string[], rows: ResultRow[]]>,
): GroupedPivotRowSubtotals =>
    Object.fromEntries(
        entries.map(([dimensions, rows]) => [
            getSubtotalKey(dimensions),
            buildWarehouseRowTotals(rows, dimensions),
        ]),
    );

const fetchRowSubtotals = async (args: {
    projectUuid: string;
    sourceQueryUuid: string;
    dimensionGroups: string[][];
    invalidateCache?: boolean;
}): Promise<GroupedPivotRowSubtotals> => {
    const entries = await Promise.all(
        args.dimensionGroups.map(
            async (
                group,
            ): Promise<[dimensions: string[], rows: ResultRow[]]> => {
                const started = await startCalculateTotalQuery({
                    projectUuid: args.projectUuid,
                    sourceQueryUuid: args.sourceQueryUuid,
                    kind: 'rowSubtotal',
                    subtotalDimensions: group,
                    invalidateCache: args.invalidateCache,
                });
                if (!started) return [group, []];
                const { queryUuid } = started;

                const query = await pollForResults(args.projectUuid, queryUuid);
                if (
                    query.status === QueryHistoryStatus.ERROR ||
                    query.status === QueryHistoryStatus.EXPIRED
                ) {
                    throw new Error(
                        query.error || 'Error computing row subtotals',
                    );
                }
                if (query.status !== QueryHistoryStatus.READY) {
                    throw new Error(
                        'Unexpected query status while polling row subtotals',
                    );
                }

                const rows = await fetchAllResultRows(
                    args.projectUuid,
                    queryUuid,
                );
                return [group, rows];
            },
        ),
    );

    return buildGroupedRowSubtotals(entries);
};

export const useAsyncCalculateRowSubtotals = ({
    projectUuid,
    sourceQueryUuid,
    dimensions,
    columnOrder,
    pivotDimensions,
    enabled,
    invalidateCache,
}: {
    projectUuid: string | undefined;
    sourceQueryUuid: string | undefined;
    dimensions: string[] | undefined;
    columnOrder: string[];
    pivotDimensions: string[] | undefined;
    enabled: boolean;
    invalidateCache?: boolean;
}) => {
    const dimensionGroups = getSubtotalDimensionGroups(
        dimensions ?? [],
        columnOrder,
        pivotDimensions ?? [],
    );

    return useQuery<GroupedPivotRowSubtotals, ApiError>({
        queryKey: [
            'calculate_async_row_subtotals',
            projectUuid,
            sourceQueryUuid,
            dimensionGroups,
            invalidateCache,
        ],
        queryFn: () => {
            if (!projectUuid || !sourceQueryUuid) {
                return Promise.reject(
                    new Error(
                        'Missing projectUuid or sourceQueryUuid for async row subtotals',
                    ),
                );
            }
            return fetchRowSubtotals({
                projectUuid,
                sourceQueryUuid,
                dimensionGroups,
                invalidateCache,
            });
        },
        enabled:
            enabled &&
            !!projectUuid &&
            !!sourceQueryUuid &&
            dimensionGroups.length > 0,
        retry: false,
    });
};





const fetchSubtotals = async (args: {
    projectUuid: string;
    sourceQueryUuid: string;
    dimensionGroups: string[][];
    pivotDimensions: string[];
    invalidateCache?: boolean;
}): Promise<GroupedSubtotals> => {
    const { projectUuid, sourceQueryUuid, dimensionGroups, pivotDimensions } =
        args;


    const dimensionKeys = new Set<string>([
        ...pivotDimensions,
        ...dimensionGroups.flat(),
    ]);

    const entries = await Promise.all(
        dimensionGroups.map(
            async (group): Promise<[string, RawResultRow[]]> => {
                const started = await startCalculateTotalQuery({
                    projectUuid,
                    sourceQueryUuid,
                    kind: 'columnSubtotal',
                    subtotalDimensions: group,
                    invalidateCache: args.invalidateCache,
                });
                if (!started) return [getSubtotalKey(group), []];
                const { queryUuid } = started;

                const query = await pollForResults(projectUuid, queryUuid);
                if (
                    query.status === QueryHistoryStatus.ERROR ||
                    query.status === QueryHistoryStatus.EXPIRED
                ) {
                    throw new Error(query.error || 'Error computing subtotals');
                }
                if (query.status !== QueryHistoryStatus.READY) {
                    throw new Error(
                        'Unexpected query status while polling subtotals',
                    );
                }

                const rows = await fetchAllResultRows(projectUuid, queryUuid);

                const records = rows.map((row) => {
                    const record: Record<string, unknown> = {};
                    for (const [fieldId, cell] of Object.entries(row)) {
                        const raw = cell?.value.raw;
                        if (dimensionKeys.has(fieldId)) {
                            record[fieldId] = raw;
                        } else {
                            const numeric = Number(raw);
                            record[fieldId] = Number.isFinite(numeric)
                                ? numeric
                                : raw;
                        }
                    }
                    return record as RawResultRow;
                });

                return [getSubtotalKey(group), records];
            },
        ),
    );

    return Object.fromEntries(entries) as GroupedSubtotals;
};

export const useAsyncCalculateSubtotals = ({
    projectUuid,
    sourceQueryUuid,
    dimensions,
    columnOrder,
    pivotDimensions,
    enabled,
    invalidateCache,
}: {
    projectUuid: string | undefined;
    sourceQueryUuid: string | undefined;
    dimensions: string[] | undefined;
    columnOrder: string[];
    pivotDimensions: string[] | undefined;
    enabled: boolean;
    invalidateCache?: boolean;
}) => {
    const dimensionGroups = getSubtotalDimensionGroups(
        dimensions ?? [],
        columnOrder,
        pivotDimensions ?? [],
    );

    return useQuery<GroupedSubtotals, ApiError>({
        queryKey: [
            'calculate_async_subtotals',
            projectUuid,
            sourceQueryUuid,
            dimensionGroups,
            pivotDimensions,
            invalidateCache,
        ],
        queryFn: () => {
            if (!projectUuid || !sourceQueryUuid) {
                return Promise.reject(
                    new Error(
                        'Missing projectUuid or sourceQueryUuid for async subtotals',
                    ),
                );
            }
            return fetchSubtotals({
                projectUuid,
                sourceQueryUuid,
                dimensionGroups,
                pivotDimensions: pivotDimensions ?? [],
                invalidateCache,
            });
        },
        enabled:
            enabled &&
            !!projectUuid &&
            !!sourceQueryUuid &&
            dimensionGroups.length > 0,
        retry: false,
    });
};
