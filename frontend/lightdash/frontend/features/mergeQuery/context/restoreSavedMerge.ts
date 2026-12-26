// @ts-nocheck
import {
    parseMergeDefinitionReference,
    parseSavedMergeDefinition,
} from '@lightdash/common';
import {
    DEFAULT_ADDITIONAL_SOURCE_ID,
    MAX_MERGE_SOURCES,
    PRIMARY_SOURCE_ID,
} from '../constants';
import { type MergeUrlState } from './mergeUrlState';










export const restoreSavedMerge = (value: unknown): MergeUrlState | null => {
    const merge = parseSavedMergeDefinition(value);
    if (!merge) return null;
    const queries = Object.entries(merge.queries);


    if (queries.length + 1 > MAX_MERGE_SOURCES) return null;
    const [[name, query]] = queries;
    const handle = DEFAULT_ADDITIONAL_SOURCE_ID;

    return {
        focus: { kind: 'source', sourceId: PRIMARY_SOURCE_ID },
        primarySourceName: merge.chartAs ?? null,
        additionalSources: [
            {
                id: handle,
                name,
                exploreName: query.explore,
                dimensions: query.dimensions,
                metrics: query.metrics,
                filters: query.filters ?? {},
                additionalMetrics: query.additionalMetrics,
                customDimensions: query.customDimensions,
            },
        ],
        joinParts: Object.entries(merge.keys).map(
            ([chartFieldId, references]) => {
                const keyName = merge.keyNames?.[chartFieldId];
                const reference = references.find(
                    (candidate) =>
                        parseMergeDefinitionReference(candidate).query === name,
                );
                return {
                    ...(keyName ? { name: keyName } : {}),
                    fieldIdBySourceId: {
                        [PRIMARY_SOURCE_ID]: chartFieldId,
                        [handle]: reference
                            ? parseMergeDefinitionReference(reference).fieldId
                            : null,
                    },
                };
            },
        ),
        joinType: merge.join,
        repeatValuesSourceIds: [
            ...(merge.chartRepeats ? [PRIMARY_SOURCE_ID] : []),
            ...(query.repeat ? [handle] : []),
        ],
        tableCalculations: merge.tableCalculations ?? [],
    };
};
