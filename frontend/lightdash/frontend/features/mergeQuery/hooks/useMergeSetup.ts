// @ts-nocheck
import {
    FeatureFlags,
    DimensionType,
    convertItemTypeToDimensionType,
    getItemLabelWithoutTableName,
    getItemId,
    getItemMap,
    getUnaccountedDimensions,
    isCustomDimension,
    isFanOutAccepted,
    isDimension,
    MergeQueryErrorKind,
    toMergedSorts,
    validateMergeQuery,
    type MergeFieldTypes,
    type MergeQuery,
    type MetricQuery,
} from '@lightdash/common';
import { useCallback, useMemo } from 'react';
import { useExplore } from '../../../hooks/useExplore';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import {
    selectMetricQuery,
    selectParameters,
    selectTableName,
    selectUnsavedChartVersion,
    useExplorerSelector,
} from '../../explorer/store';
import {
    DEFAULT_ADDITIONAL_SOURCE_ID,
    EMPTY_MERGE,
    emptyMergeSource,
    PRIMARY_SOURCE_ID,
} from '../constants';
import { useMergeSafe } from '../context/useMerge';
import {
    rankJoinFieldCandidates,
    type JoinFieldCandidate,
    type RankedJoinFieldCandidates,
} from '../utils/rankJoinFieldCandidates';
import { useMergeSourceNames } from './useMergeSourceNames';










export const useMergeSetup = () => {
    const { data: mergeFlag } = useServerFeatureFlag(FeatureFlags.MergeQueries);
    const tableName = useExplorerSelector(selectTableName);
    const metricQuery = useExplorerSelector(selectMetricQuery);
    const parameters = useExplorerSelector(selectParameters);
    const unsavedChartVersion = useExplorerSelector(selectUnsavedChartVersion);
    const mergeContext = useMergeSafe();
    const {
        isMerging,
        additionalSources,
        joinParts,
        joinType,
        repeatValuesSourceIds,
        tableCalculations,
        setRepeatValues,
    } = mergeContext ?? EMPTY_MERGE;
    const { run, isRunning, runErrors, mergeResults } = mergeContext ?? {};
    const additionalSource =
        additionalSources[0] ?? emptyMergeSource(DEFAULT_ADDITIONAL_SOURCE_ID);
    const additionalSourceId = additionalSource.id;

    const sourceNames = useMergeSourceNames();
    const primaryRuntimeId = sourceNames.nameByHandle[PRIMARY_SOURCE_ID];
    const additionalRuntimeId =
        sourceNames.nameByHandle[additionalSourceId] ?? additionalSourceId;

    const { data: primaryExplore } = useExplore(tableName, {
        refetchOnMount: false,
    });
    const { data: additionalExplore } = useExplore(
        additionalSource.exploreName ?? undefined,
        { refetchOnMount: false },
    );

    const additionalMetricQuery = useMemo<MetricQuery>(
        () => ({
            exploreName: additionalSource.exploreName ?? '',
            dimensions: additionalSource.dimensions,
            metrics: additionalSource.metrics,
            filters: additionalSource.filters,
            sorts: [],
            limit: metricQuery.limit,
            tableCalculations: [],
            additionalMetrics: additionalSource.additionalMetrics,
            customDimensions: additionalSource.customDimensions,
        }),
        [additionalSource, metricQuery.limit],
    );
    const primaryItemMap = useMemo(
        () =>
            primaryExplore
                ? getItemMap(
                      primaryExplore,
                      metricQuery.additionalMetrics,
                      metricQuery.tableCalculations,
                      metricQuery.customDimensions,
                  )
                : {},
        [primaryExplore, metricQuery],
    );
    const additionalItemMap = useMemo(
        () =>
            additionalExplore
                ? getItemMap(
                      additionalExplore,
                      additionalMetricQuery.additionalMetrics,
                      additionalMetricQuery.tableCalculations,
                      additionalMetricQuery.customDimensions,
                  )
                : {},
        [additionalExplore, additionalMetricQuery],
    );








    const suggestedPair = useMemo<Record<string, string> | null>(() => {
        if (!primaryExplore || !additionalExplore) return null;
        const classOf = (type: DimensionType) =>
            type === DimensionType.DATE || type === DimensionType.TIMESTAMP
                ? 'temporal'
                : type;

        let best: Record<string, string> | null = null;
        let bestScore = 0;
        metricQuery.dimensions.forEach((primaryFieldId) => {
            const primaryItem = primaryItemMap[primaryFieldId];
            if (
                !primaryItem ||
                (!isDimension(primaryItem) && !isCustomDimension(primaryItem))
            )
                return;
            additionalSource.dimensions.forEach((additionalFieldId) => {
                const additionalItem = additionalItemMap[additionalFieldId];
                if (
                    !additionalItem ||
                    (!isDimension(additionalItem) &&
                        !isCustomDimension(additionalItem))
                )
                    return;
                const primaryType = convertItemTypeToDimensionType(primaryItem);
                const additionalType =
                    convertItemTypeToDimensionType(additionalItem);
                if (classOf(primaryType) !== classOf(additionalType)) return;
                const isTemporal = classOf(primaryType) === 'temporal';
                if (
                    isTemporal &&
                    (isDimension(primaryItem)
                        ? (primaryItem.timeInterval ?? null)
                        : null) !==
                        (isDimension(additionalItem)
                            ? (additionalItem.timeInterval ?? null)
                            : null)
                ) {
                    return;
                }
                let score = 1;
                if (isTemporal) score += 3;
                if (primaryItem.name === additionalItem.name) score += 4;
                if (score > bestScore) {
                    bestScore = score;
                    best = {
                        [PRIMARY_SOURCE_ID]: primaryFieldId,
                        [additionalSourceId]: additionalFieldId,
                    };
                }
            });
        });
        return best;
    }, [
        primaryExplore,
        additionalExplore,
        primaryItemMap,
        additionalItemMap,
        metricQuery.dimensions,
        additionalSource.dimensions,
        additionalSourceId,
    ]);





    const availablePrimaryJoinItems = useMemo(
        () =>
            Object.entries(primaryItemMap).flatMap(([id, item]) =>
                isDimension(item) ||
                (isCustomDimension(item) && metricQuery.dimensions.includes(id))
                    ? [item]
                    : [],
            ),
        [primaryItemMap, metricQuery.dimensions],
    );
    const availableAdditionalJoinItems = useMemo(
        () =>
            Object.entries(additionalItemMap).flatMap(([id, item]) =>
                isDimension(item) ||
                (isCustomDimension(item) &&
                    additionalSource.dimensions.includes(id))
                    ? [item]
                    : [],
            ),
        [additionalItemMap, additionalSource.dimensions],
    );




    const getJoinCandidates = useCallback(
        (
            side: 'primary' | 'additional',
            counterpartFieldId: string | null,
        ): RankedJoinFieldCandidates<JoinFieldCandidate> => {
            const counterpart = counterpartFieldId
                ? (side === 'primary' ? additionalItemMap : primaryItemMap)[
                      counterpartFieldId
                  ]
                : undefined;
            return rankJoinFieldCandidates(
                side === 'primary'
                    ? availablePrimaryJoinItems
                    : availableAdditionalJoinItems,
                counterpart &&
                    (isDimension(counterpart) || isCustomDimension(counterpart))
                    ? counterpart
                    : undefined,
            );
        },
        [
            primaryItemMap,
            additionalItemMap,
            availablePrimaryJoinItems,
            availableAdditionalJoinItems,
        ],
    );





    const effectiveParts = useMemo(() => {
        const soleSuggestion = (
            side: 'primary' | 'additional',
            counterpartFieldId: string | null,
        ) => {
            const { suggested } = getJoinCandidates(side, counterpartFieldId);
            return suggested.length === 1 ? getItemId(suggested[0]) : null;
        };
        return joinParts.map((part, index) => {
            const chosenPrimary = part.fieldIdBySourceId[PRIMARY_SOURCE_ID];
            const chosenAdditional = part.fieldIdBySourceId[additionalSourceId];
            const savedName = part.name ? { name: part.name } : {};
            if (index > 0) {
                return {
                    ...savedName,
                    fieldIdBySourceId: {
                        [PRIMARY_SOURCE_ID]: chosenPrimary ?? null,
                        [additionalSourceId]: chosenAdditional ?? null,
                    },
                };
            }
            const primary =
                chosenPrimary ??
                suggestedPair?.[PRIMARY_SOURCE_ID] ??
                soleSuggestion('primary', chosenAdditional ?? null) ??
                metricQuery.dimensions[0] ??
                null;
            const additional =
                chosenAdditional ??
                suggestedPair?.[additionalSourceId] ??
                soleSuggestion('additional', primary) ??
                additionalSource.dimensions[0] ??
                null;
            return {
                ...savedName,
                fieldIdBySourceId: {
                    [PRIMARY_SOURCE_ID]: primary,
                    [additionalSourceId]: additional,
                },
            };
        });
    }, [
        joinParts,
        suggestedPair,
        getJoinCandidates,
        metricQuery.dimensions,
        additionalSource.dimensions,
        additionalSourceId,
    ]);
    const completeParts = effectiveParts.filter(
        (part) =>
            part.fieldIdBySourceId[PRIMARY_SOURCE_ID] &&
            part.fieldIdBySourceId[additionalSourceId],
    );



    const labelFor = useCallback(
        (fieldId: string) => {
            const item = primaryItemMap[fieldId] ?? additionalItemMap[fieldId];
            return item ? getItemLabelWithoutTableName(item) : fieldId;
        },
        [primaryItemMap, additionalItemMap],
    );




    const unaccountedPrimary = useMemo(
        () =>
            getUnaccountedDimensions(
                { id: PRIMARY_SOURCE_ID, metricQuery },
                completeParts.map((part) => ({
                    name:
                        part.name ??
                        (part.fieldIdBySourceId[PRIMARY_SOURCE_ID] as string),
                    fieldIdBySourceId: {
                        [PRIMARY_SOURCE_ID]: part.fieldIdBySourceId[
                            PRIMARY_SOURCE_ID
                        ] as string,
                    },
                })),
            ),
        [metricQuery, completeParts],
    );
    const unaccountedAdditional = useMemo(
        () =>
            getUnaccountedDimensions(
                {
                    id: additionalSourceId,
                    metricQuery: additionalMetricQuery,
                },
                completeParts.map((part) => ({
                    name:
                        part.name ??
                        (part.fieldIdBySourceId[PRIMARY_SOURCE_ID] as string),
                    fieldIdBySourceId: {
                        [additionalSourceId]: part.fieldIdBySourceId[
                            additionalSourceId
                        ] as string,
                    },
                })),
            ),
        [additionalMetricQuery, completeParts, additionalSourceId],
    );







    const sourceIdsForFanOut = useMemo(
        () =>
            [PRIMARY_SOURCE_ID, additionalSourceId].map((id) => ({
                id,
                repeatValues: repeatValuesSourceIds.includes(id),
            })),
        [additionalSourceId, repeatValuesSourceIds],
    );
    const fanOut = useMemo(
        () => [
            ...(unaccountedPrimary.length > 0 &&
            !isFanOutAccepted(sourceIdsForFanOut, PRIMARY_SOURCE_ID)
                ? [
                      {
                          sourceId: PRIMARY_SOURCE_ID,
                          fields: unaccountedPrimary,
                      },
                  ]
                : []),
            ...(unaccountedAdditional.length > 0 &&
            !isFanOutAccepted(sourceIdsForFanOut, additionalSourceId)
                ? [
                      {
                          sourceId: additionalSourceId,
                          fields: unaccountedAdditional,
                      },
                  ]
                : []),
        ],
        [
            unaccountedPrimary,
            unaccountedAdditional,
            additionalSourceId,
            sourceIdsForFanOut,
        ],
    );



    const primaryJoinItems = useMemo(
        () =>
            metricQuery.dimensions
                .map((id) => primaryItemMap[id])
                .filter(
                    (item) =>
                        !!item &&
                        (isDimension(item) || isCustomDimension(item)),
                ),
        [primaryItemMap, metricQuery.dimensions],
    );
    const additionalJoinItems = useMemo(
        () =>
            additionalSource.dimensions
                .map((id) => additionalItemMap[id])
                .filter(
                    (item) =>
                        !!item &&
                        (isDimension(item) || isCustomDimension(item)),
                ),
        [additionalItemMap, additionalSource.dimensions],
    );





    const suggestedAvailablePair = useMemo<Record<
        string,
        string
    > | null>(() => {
        let best: Record<string, string> | null = null;
        let bestScore = 0;
        const normalize = (value: string) =>
            value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');

        availablePrimaryJoinItems.forEach((primaryItem) => {
            availableAdditionalJoinItems.forEach((additionalItem) => {
                const primaryType = convertItemTypeToDimensionType(primaryItem);
                const additionalType =
                    convertItemTypeToDimensionType(additionalItem);
                const primaryIsTemporal =
                    primaryType === DimensionType.DATE ||
                    primaryType === DimensionType.TIMESTAMP;
                const additionalIsTemporal =
                    additionalType === DimensionType.DATE ||
                    additionalType === DimensionType.TIMESTAMP;
                if (
                    primaryIsTemporal !== additionalIsTemporal ||
                    (!primaryIsTemporal && primaryType !== additionalType)
                )
                    return;
                if (
                    primaryIsTemporal &&
                    (isDimension(primaryItem)
                        ? primaryItem.timeInterval
                        : null) !==
                        (isDimension(additionalItem)
                            ? additionalItem.timeInterval
                            : null)
                )
                    return;

                const sameName =
                    normalize(primaryItem.name) ===
                    normalize(additionalItem.name);
                const sameLabel =
                    normalize(getItemLabelWithoutTableName(primaryItem)) ===
                    normalize(getItemLabelWithoutTableName(additionalItem));
                if (!sameName && !sameLabel) return;

                const identifier = /(^|_)id$|(^|_)key$/i.test(primaryItem.name);
                const additionalFieldId = getItemId(additionalItem);
                const belongsToAdditionalRoot = additionalFieldId.startsWith(
                    `${additionalSource.exploreName}_`,
                );
                const score =
                    (sameName ? 6 : 0) +
                    (sameLabel ? 4 : 0) +
                    (identifier ? 4 : 0) +
                    (belongsToAdditionalRoot ? 3 : 0) +
                    (primaryIsTemporal ? 2 : 0);
                if (score > bestScore) {
                    bestScore = score;
                    best = {
                        [PRIMARY_SOURCE_ID]: getItemId(primaryItem),
                        [additionalSourceId]: additionalFieldId,
                    };
                }
            });
        });

        return best;
    }, [
        availablePrimaryJoinItems,
        availableAdditionalJoinItems,
        additionalSource.exploreName,
        additionalSourceId,
    ]);


    const primaryExploreLabel = primaryExplore?.label ?? tableName;
    const additionalExploreLabel =
        additionalExplore?.label ?? additionalSource.exploreName;

    const primaryJoinField =
        effectiveParts[0]?.fieldIdBySourceId[PRIMARY_SOURCE_ID];
    const joinFieldLabel = primaryJoinField
        ? labelFor(primaryJoinField)
        : 'the join key';

    const unaccountedTotal =
        unaccountedPrimary.length + unaccountedAdditional.length;



    const mergeQuery = useMemo<MergeQuery | null>(() => {


        if (!metricQuery.exploreName) return null;
        if (!additionalSource.exploreName || completeParts.length === 0)
            return null;



        const joinKey = completeParts.map((part) => ({
            name:
                part.name ??
                (part.fieldIdBySourceId[PRIMARY_SOURCE_ID] as string),
            fieldIdBySourceId: {
                [primaryRuntimeId]: part.fieldIdBySourceId[
                    PRIMARY_SOURCE_ID
                ] as string,
                [additionalRuntimeId]: part.fieldIdBySourceId[
                    additionalSourceId
                ] as string,
            },
        }));

        const repeat = (handle: string) =>
            repeatValuesSourceIds.includes(handle)
                ? { repeatValues: true }
                : {};
        return {
            sources: [
                {
                    ...repeat(PRIMARY_SOURCE_ID),
                    id: primaryRuntimeId,
                    metricQuery,
                },
                {
                    ...repeat(additionalSourceId),
                    id: additionalRuntimeId,
                    metricQuery: additionalMetricQuery,
                },
            ],
            joinKey,
            joinType,
            tableCalculations,


            sorts: toMergedSorts({
                sorts: metricQuery.sorts,
                primarySourceId: primaryRuntimeId,
                primaryMetricQuery: metricQuery,
                joinKey,
            }),
            limit: metricQuery.limit,
        };
    }, [
        additionalSource.exploreName,
        additionalSourceId,
        primaryRuntimeId,
        additionalRuntimeId,
        completeParts,
        metricQuery,
        additionalMetricQuery,
        joinType,
        repeatValuesSourceIds,
        tableCalculations,
    ]);





    const joinFieldTypes = useMemo<MergeFieldTypes>(() => {
        const collect = (itemMap: typeof primaryItemMap) =>
            Object.entries(itemMap).flatMap(([id, item]) =>
                isDimension(item) || isCustomDimension(item)
                    ? [
                          [
                              id,
                              {
                                  type: convertItemTypeToDimensionType(item),
                                  timeInterval: isDimension(item)
                                      ? (item.timeInterval ?? null)
                                      : null,
                                  timestampDomain: isDimension(item)
                                      ? item.timestampDomain
                                      : undefined,
                              },
                          ] as const,
                      ]
                    : [],
            );
        return {
            [primaryRuntimeId]: Object.fromEntries(collect(primaryItemMap)),
            [additionalRuntimeId]: Object.fromEntries(
                collect(additionalItemMap),
            ),
        };
    }, [
        primaryItemMap,
        additionalItemMap,
        primaryRuntimeId,
        additionalRuntimeId,
    ]);

    const joinKeyErrors = useMemo(
        () =>
            mergeQuery
                ? validateMergeQuery(mergeQuery, joinFieldTypes).filter(
                      (error) =>
                          error.kind ===
                              MergeQueryErrorKind.JOIN_KEY_TYPE_MISMATCH ||
                          error.kind ===
                              MergeQueryErrorKind.JOIN_KEY_GRANULARITY_MISMATCH,
                  )
                : [],
        [mergeQuery, joinFieldTypes],
    );





    const setupStep = !additionalSource.exploreName
        ? 'Choose data to combine'
        : additionalSource.metrics.length === 0
          ? `Add at least one metric from ${additionalExploreLabel ?? 'the second table'}`
          : !effectiveParts.every(
                  (part) =>
                      part.fieldIdBySourceId[PRIMARY_SOURCE_ID] &&
                      part.fieldIdBySourceId[additionalSourceId],
              )
            ? 'Pick a field from each query to join on'
            : null;
    const isIncomplete = setupStep !== null;

    const blockingReason =
        setupStep ??
        (joinKeyErrors.length > 0
            ? 'These queries cannot be joined on that field'
            : fanOut.length > 0
              ? 'A field is only in one of the queries'
              : null);

    const canRun =
        mergeFlag?.enabled === true &&
        !!mergeQuery &&
        completeParts.length > 0 &&
        completeParts.length === effectiveParts.length &&
        !!additionalSource.exploreName &&
        additionalSource.metrics.length > 0 &&
        joinKeyErrors.length === 0 &&
        fanOut.length === 0;

    const handleRun = useCallback(() => {
        if (mergeFlag?.enabled === true && mergeQuery)
            run?.(mergeQuery, parameters, unsavedChartVersion);
    }, [mergeFlag?.enabled, mergeQuery, run, parameters, unsavedChartVersion]);
    return {

        isMerging,
        additionalSource,
        additionalSourceId,
        joinType,
        repeatValuesSourceIds,
        setRepeatValues,
        run,
        isRunning,
        runErrors,
        mergeResults,

        effectiveParts,
        labelFor,
        primaryItemMap,
        additionalItemMap,
        unaccountedPrimary,
        unaccountedAdditional,
        unaccountedTotal,
        fanOut,
        joinFieldLabel,
        primaryJoinItems,
        additionalJoinItems,
        availablePrimaryJoinItems,
        availableAdditionalJoinItems,
        getJoinCandidates,
        suggestedAvailablePair,
        primaryExploreLabel,
        additionalExploreLabel,
        joinKeyErrors,
        setupStep,
        isIncomplete,
        blockingReason,
        canRun,
        handleRun,
        mergeQuery,
        sourceNames,
    };
};
