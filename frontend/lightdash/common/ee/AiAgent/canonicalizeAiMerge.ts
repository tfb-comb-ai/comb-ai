// @ts-nocheck
import {
    isMergeMetricSource,
    MERGE_TABLE_NAME,
    type MergeQuery,
    type MergeQueryMetricSource,
} from '../../types/mergeQuery';
import { getItemId } from '../../utils/item';

export type CanonicalAiMerge = {
    mergeQuery: Omit<MergeQuery, 'sources'> & {
        sources: MergeQueryMetricSource[];
    };

    fieldIdByAiFieldId: Record<string, string>;
};



const mergedColumnId = (table: string, name: string) =>
    getItemId({ table, name });







export const canonicalizeAiMerge = (
    mergeQuery: MergeQuery,
): CanonicalAiMerge | null => {
    if (mergeQuery.sources.length !== 2) return null;


    const metricSources = mergeQuery.sources.filter(isMergeMetricSource);
    if (metricSources.length !== 2) return null;
    const [primary, additional] = metricSources;

    const primaryName = primary.metricQuery.exploreName;
    const additionalName =
        additional.metricQuery.exploreName === primaryName
            ? `${primaryName}_2`
            : additional.metricQuery.exploreName;
    const idBySourceId: Record<string, string> = {
        [primary.id]: primaryName,
        [additional.id]: additionalName,
    };

    const fieldIdByAiFieldId: Record<string, string> = {};
    metricSources.forEach((source) => {
        const canonicalId = idBySourceId[source.id];
        [
            ...source.metricQuery.metrics,
            ...source.metricQuery.tableCalculations.map(
                (calculation) => calculation.name,
            ),
        ].forEach((column) => {
            fieldIdByAiFieldId[mergedColumnId(source.id, column)] =
                mergedColumnId(canonicalId, column);
        });
    });


    const joinKey = mergeQuery.joinKey.map((part) => {
        const name = part.fieldIdBySourceId[primary.id];
        fieldIdByAiFieldId[mergedColumnId(MERGE_TABLE_NAME, part.name)] =
            mergedColumnId(MERGE_TABLE_NAME, name);
        return {
            name,
            fieldIdBySourceId: Object.fromEntries(
                Object.entries(part.fieldIdBySourceId).map(
                    ([sourceId, fieldId]) => [idBySourceId[sourceId], fieldId],
                ),
            ),
        };
    });

    return {
        mergeQuery: {
            sources: metricSources.map((source) => ({
                id: idBySourceId[source.id],
                metricQuery: source.metricQuery,
            })),
            joinKey,
            joinType: mergeQuery.joinType,
            tableCalculations: mergeQuery.tableCalculations,
            limit: mergeQuery.limit,
        },
        fieldIdByAiFieldId,
    };
};







export const remapFieldIdsDeep = <T>(
    value: T,
    fieldIdMap: Record<string, string>,
): T => {
    if (typeof value === 'string') {
        return (fieldIdMap[value] ?? value) as T;
    }
    if (Array.isArray(value)) {
        return value.map((item) => remapFieldIdsDeep(item, fieldIdMap)) as T;
    }
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
                fieldIdMap[key] ?? key,
                remapFieldIdsDeep(item, fieldIdMap),
            ]),
        ) as T;
    }
    return value;
};
