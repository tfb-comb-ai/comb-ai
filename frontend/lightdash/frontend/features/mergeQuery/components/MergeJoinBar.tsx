// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { FeatureFlags, getItemId, MergeJoinType } from '@lightdash/common';
import {
    ActionIcon,
    Anchor,
    Box,
    Group,
    Radio,
    SimpleGrid,
    Stack,
    Text,
} from '@mantine/core';
import {
    IconAlertTriangle,
    IconInfoCircle,
    IconPlus,
    IconX,
} from '@tabler/icons-react';
import { useId, useMemo, useState, type FC, type ReactNode } from 'react';
import FieldSelect from '../../../components/common/FieldSelect';
import MantineIcon from '../../../components/common/MantineIcon';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import { selectTableName, useExplorerSelector } from '../../explorer/store';
import { EMPTY_MERGE, PRIMARY_SOURCE_ID } from '../constants';
import { useMergeSafe } from '../context/useMerge';
import { useMergeSetup } from '../hooks/useMergeSetup';
import { useMergeSourceNames } from '../hooks/useMergeSourceNames';
import { getMergeSourcesWithoutValues } from '../utils/getMergeSourcesWithoutValues';
import styles from './MergeJoinBar.module.css';
import { getJoinClauseLabel } from './mergeJoinLabels';


const Note: FC<{ tone: 'muted' | 'warn'; children: ReactNode }> = ({
    tone,
    children,
}) => (
    <Group className={styles.note} gap={6} wrap="nowrap">
        <MantineIcon
            className={styles.noteIcon}
            icon={tone === 'warn' ? IconAlertTriangle : IconInfoCircle}
            color={tone === 'warn' ? 'orange.7' : 'dimmed'}
            size={14}
        />
        <Text
            span
            size="xs"
            className={styles.noteText}
            c={tone === 'warn' ? undefined : 'dimmed'}
        >
            {children}
        </Text>
    </Group>
);

type JoinTypeOption = {
    value: MergeJoinType;
    label: string;
    help: string;
};

const SourceLabel: FC<{ label: string }> = ({ label }) => (
    <Group gap={6} wrap="nowrap" className={styles.sourceLabel}>
        <Text size="xs" fw={600} truncate title={label}>
            {label}
        </Text>
    </Group>
);

const JoinTypeDiagram: FC<{ type: MergeJoinType }> = ({ type }) => {
    const clipId = useId();

    return (
        <svg aria-hidden className={styles.joinTypeDiagram} viewBox="0 0 48 28">
            <defs>
                <clipPath id={clipId}>
                    <circle cx="18" cy="14" r="10" />
                </clipPath>
            </defs>
            {type === MergeJoinType.LEFT ? (
                <circle
                    className={styles.retainedRegion}
                    cx="18"
                    cy="14"
                    r="10"
                />
            ) : null}
            {type === MergeJoinType.FULL ? (
                <>
                    <circle
                        className={styles.retainedRegion}
                        cx="18"
                        cy="14"
                        r="10"
                    />
                    <circle
                        className={styles.retainedRegion}
                        cx="30"
                        cy="14"
                        r="10"
                    />
                </>
            ) : null}
            {type === MergeJoinType.INNER ? (
                <circle
                    className={styles.retainedRegion}
                    cx="30"
                    cy="14"
                    r="10"
                    clipPath={`url(#${clipId})`}
                />
            ) : null}
            <circle className={styles.circleOutline} cx="18" cy="14" r="10" />
            <circle className={styles.circleOutline} cx="30" cy="14" r="10" />
        </svg>
    );
};

const JoinTypePicker: FC<{
    value: MergeJoinType;
    options: JoinTypeOption[];
    onChange: (value: MergeJoinType) => void;
}> = ({ value, options, onChange }) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Radio.Group
        aria-label={shuziBiTranslate("lightdash:ui_join_type_e4f5ef0d")}
        value={value}
        onChange={(nextValue) => onChange(nextValue as MergeJoinType)}
    >
        <SimpleGrid className={styles.joinTypeGrid} cols={3} spacing={4}>
            {options.map((option) => (
                <Radio.Card
                    className={styles.joinTypeCard}
                    key={option.value}
                    value={option.value}
                    radius="sm"
                    withBorder={false}
                    aria-label={`${option.label}: ${option.help}`}
                >
                    <Group
                        className={styles.joinTypeOption}
                        gap={6}
                        wrap="nowrap"
                    >
                        <JoinTypeDiagram type={option.value} />
                        <Text span size="xs" fw={600} truncate>
                            {option.label}
                        </Text>
                    </Group>
                </Radio.Card>
            ))}
        </SimpleGrid>
    </Radio.Group>
); };










export const MergeJoinBar: FC<{ guided?: boolean }> = ({ guided = false }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { data: mergeFlag } = useServerFeatureFlag(FeatureFlags.MergeQueries);
    const tableName = useExplorerSelector(selectTableName);
    const mergeContext = useMergeSafe();
    const { handleByName } = useMergeSourceNames();
    const {
        isMerging,
        readOnly,
        additionalSources,
        joinType,
        repeatValuesSourceIds,
        setJoinField,
        addJoinPart,
        removeJoinPart,
        setJoinType,
        setRepeatValues,
    } = mergeContext ?? EMPTY_MERGE;
    const additionalSource = additionalSources[0];
    const additionalSourceId = additionalSource?.id;
    const { runErrors, mergeResults } = mergeContext ?? {};

    const {
        effectiveParts,
        labelFor,
        fanOut,
        joinKeyErrors,
        joinFieldLabel,
        availablePrimaryJoinItems,
        availableAdditionalJoinItems,
        getJoinCandidates,
        suggestedAvailablePair,
        primaryExploreLabel,
        additionalExploreLabel,
        isIncomplete,
        blockingReason,
    } = useMergeSetup();



    const [editingOverride, setEditingOverride] = useState<boolean | null>(
        null,
    );
    const expanded =
        !readOnly &&
        !!additionalSource?.exploreName &&
        (guided || (editingOverride ?? isIncomplete));



    const sourcesWithoutValues = useMemo(
        () =>
            mergeResults
                ? getMergeSourcesWithoutValues({
                      rows: mergeResults.results.rows,
                      fieldOrigins: mergeResults.fieldOrigins,
                      complete: mergeResults.results.hasFetchedAllRows,
                  })
                : [],
        [mergeResults],
    );

    if (!mergeContext || !tableName || mergeFlag?.enabled !== true) return null;
    if (!isMerging) return null;
    if (!additionalSource?.exploreName || !additionalSourceId) return null;

    const thisQuery = primaryExploreLabel || 'this query';
    const otherQuery = additionalExploreLabel || 'the other query';
    const keepOptions: JoinTypeOption[] = [
        {
            value: MergeJoinType.INNER,
            label: shuziBiTranslate("lightdash:ui_inner_acf024cd"),
            help: `Inner join · Only the ${joinFieldLabel} values in both ${thisQuery} and ${otherQuery}. Everything unmatched is dropped.`,
        },
        {
            value: MergeJoinType.LEFT,
            label: shuziBiTranslate("lightdash:ui_left_da554856"),
            help: `Left join · Only the ${joinFieldLabel} values in ${thisQuery}. Anything found solely in ${otherQuery} is dropped.`,
        },
        {
            value: MergeJoinType.FULL,
            label: shuziBiTranslate("lightdash:ui_full_outer_b41ef014"),
            help: `Full outer join · Every ${joinFieldLabel} from either query. Where one side has no match, its columns are blank.`,
        },
    ];
    const activeKeep =
        keepOptions.find((option) => option.value === joinType) ??
        keepOptions[0];
    const mergeError = mergeResults?.results.error ?? null;

    const summary = isIncomplete ? (
        <> <ShuziBiText i18nKey="lightdash:ui_match_7a5bc505" /> <b>{thisQuery}</b> <ShuziBiText i18nKey="lightdash:native_filters_betweenJoiner" /> <b>{otherQuery}</b> <ShuziBiText i18nKey="lightdash:ui_on_a_shared_field_6b182440" /> </>
    ) : (
        <> <ShuziBiText i18nKey="lightdash:ui_joined_on_9feb2f21" />{' '}
            <b>
                {effectiveParts
                    .map((part) => {
                        const primaryFieldId =
                            part.fieldIdBySourceId[PRIMARY_SOURCE_ID];
                        const additionalFieldId =
                            part.fieldIdBySourceId[additionalSourceId];
                        return getJoinClauseLabel(
                            thisQuery,
                            primaryFieldId ? labelFor(primaryFieldId) : '?',
                            otherQuery,
                            additionalFieldId
                                ? labelFor(additionalFieldId)
                                : '?',
                        );
                    })
                    .join(' AND ')}
            </b>{' '}
            · <b>{activeKeep.label}</b>
        </>
    );

    return (
        <Box className={styles.root}>


            <Box>
                {!guided && (
                    <Box className={styles.bar} data-expanded={expanded}>
                        <Text className={styles.summary} span truncate>
                            {summary}
                        </Text>
                        {!readOnly && (
                            <Anchor
                                component="button"
                                type="button"
                                size="xs"
                                fw={600}
                                onClick={() => setEditingOverride(!expanded)}
                            >
                                {expanded ? shuziBiTranslate("lightdash:ui_done_b01f4f95") : shuziBiTranslate("lightdash:ui_edit_21077124")}
                            </Anchor>
                        )}
                    </Box>
                )}

                {expanded && (
                    <Box className={styles.editor} data-guided={guided}>
                        <Text size="xs" fw={600}> <ShuziBiText i18nKey="lightdash:ui_join_conditions_791bbffb" /> </Text>
                        {effectiveParts.map((part, index) => {
                            const primaryCandidates = getJoinCandidates(
                                'primary',
                                part.fieldIdBySourceId[additionalSourceId],
                            );
                            const additionalCandidates = getJoinCandidates(
                                'additional',
                                part.fieldIdBySourceId[PRIMARY_SOURCE_ID],
                            );
                            return (
                                // eslint-disable-next-line react/no-array-index-key
                                <Box className={styles.pair} key={index}>
                                    {index > 0 ? (
                                        <Box className={styles.andDivider}>
                                            <Text
                                                span
                                                size="xs"
                                                c="dimmed"
                                                fw={600}
                                            > <ShuziBiText i18nKey="lightdash:ui_and_9152d9e7" /> </Text>
                                        </Box>
                                    ) : null}
                                    {index === 0 &&
                                        !part.fieldIdBySourceId[
                                            PRIMARY_SOURCE_ID
                                        ] &&
                                        !part.fieldIdBySourceId[
                                            additionalSourceId
                                        ] &&
                                        suggestedAvailablePair && (
                                            <Box className={styles.suggestion}>
                                                <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_suggested_14354589" />{' '}
                                                    <Text
                                                        span
                                                        inherit
                                                        fw={600}
                                                        c="gray.7"
                                                    >
                                                        {getJoinClauseLabel(
                                                            thisQuery,
                                                            labelFor(
                                                                suggestedAvailablePair[
                                                                    PRIMARY_SOURCE_ID
                                                                ],
                                                            ),
                                                            otherQuery,
                                                            labelFor(
                                                                suggestedAvailablePair[
                                                                    additionalSourceId
                                                                ],
                                                            ),
                                                        )}
                                                    </Text>
                                                </Text>
                                                <Anchor
                                                    component="button"
                                                    type="button"
                                                    size="xs"
                                                    fw={600}
                                                    onClick={() => {
                                                        const primaryField =
                                                            suggestedAvailablePair[
                                                                PRIMARY_SOURCE_ID
                                                            ];
                                                        const additionalField =
                                                            suggestedAvailablePair[
                                                                additionalSourceId
                                                            ];
                                                        if (
                                                            !primaryField ||
                                                            !additionalField
                                                        )
                                                            return;
                                                        setJoinField(
                                                            index,
                                                            PRIMARY_SOURCE_ID,
                                                            primaryField,
                                                        );
                                                        setJoinField(
                                                            index,
                                                            additionalSourceId,
                                                            additionalField,
                                                        );
                                                    }}
                                                > <ShuziBiText i18nKey="lightdash:ui_use_suggestion_7d4ac3df" /> </Anchor>
                                            </Box>
                                        )}
                                    <Box className={styles.pairFields}>
                                        <Stack
                                            gap={4}
                                            className={styles.fieldSide}
                                        >
                                            <SourceLabel label={thisQuery} />
                                            <FieldSelect
                                                aria-label={shuziBiTranslate("lightdash:template_476a51f86b4a", {v0: String(thisQuery)})}
                                                size="xs"
                                                placeholder={shuziBiTranslate("lightdash:ui_choose_a_field_643f5b5d")}
                                                hasGrouping
                                                items={
                                                    availablePrimaryJoinItems
                                                }
                                                suggestedItems={
                                                    primaryCandidates.suggested
                                                }
                                                inactiveItemIds={primaryCandidates.incompatible.map(
                                                    getItemId,
                                                )}
                                                item={availablePrimaryJoinItems.find(
                                                    (candidate) =>
                                                        getItemId(candidate) ===
                                                        part.fieldIdBySourceId[
                                                            PRIMARY_SOURCE_ID
                                                        ],
                                                )}
                                                onChange={(value) =>
                                                    setJoinField(
                                                        index,
                                                        PRIMARY_SOURCE_ID,
                                                        value
                                                            ? getItemId(value)
                                                            : null,
                                                    )
                                                }
                                            />
                                        </Stack>
                                        <Text
                                            className={styles.operator}
                                            aria-hidden
                                            size="sm"
                                            fw={600}
                                        >
                                            =
                                        </Text>
                                        <Stack
                                            gap={4}
                                            className={styles.fieldSide}
                                        >
                                            <SourceLabel label={otherQuery} />
                                            <FieldSelect
                                                aria-label={shuziBiTranslate("lightdash:template_476a51f86b4a", {v0: String(otherQuery)})}
                                                size="xs"
                                                placeholder={shuziBiTranslate("lightdash:ui_choose_a_field_643f5b5d")}
                                                hasGrouping
                                                items={
                                                    availableAdditionalJoinItems
                                                }
                                                suggestedItems={
                                                    additionalCandidates.suggested
                                                }
                                                inactiveItemIds={additionalCandidates.incompatible.map(
                                                    getItemId,
                                                )}
                                                item={availableAdditionalJoinItems.find(
                                                    (candidate) =>
                                                        getItemId(candidate) ===
                                                        part.fieldIdBySourceId[
                                                            additionalSourceId
                                                        ],
                                                )}
                                                onChange={(value) =>
                                                    setJoinField(
                                                        index,
                                                        additionalSourceId,
                                                        value
                                                            ? getItemId(value)
                                                            : null,
                                                    )
                                                }
                                            />
                                        </Stack>
                                        {effectiveParts.length > 1 ? (
                                            <ActionIcon
                                                className={styles.removeKey}
                                                size="sm"
                                                onClick={() =>
                                                    removeJoinPart(index)
                                                }
                                                aria-label={shuziBiTranslate("lightdash:template_5c064dcf8df9", {v0: String(index + 1)})}
                                            >
                                                <MantineIcon
                                                    icon={IconX}
                                                    size={14}
                                                />
                                            </ActionIcon>
                                        ) : (
                                            <Box
                                                aria-hidden
                                                className={
                                                    styles.removeKeySpacer
                                                }
                                            />
                                        )}
                                    </Box>
                                </Box>
                            );
                        })}

                        <Anchor
                            component="button"
                            type="button"
                            size="xs"
                            c="dimmed"
                            onClick={addJoinPart}
                        >
                            <Group gap={4} wrap="nowrap">
                                <MantineIcon icon={IconPlus} size={12} /> <ShuziBiText i18nKey="lightdash:ui_add_join_condition_832ea8d0" /> </Group>
                        </Anchor>

                        <Stack gap={4} mt={2}>
                            <Text size="xs" fw={600}> <ShuziBiText i18nKey="lightdash:ui_join_type_e4f5ef0d" /> </Text>
                            <JoinTypePicker
                                value={joinType}
                                options={keepOptions}
                                onChange={setJoinType}
                            />
                        </Stack>



                        <Note tone="muted">{activeKeep.help}</Note>
                    </Box>
                )}
            </Box>

            {blockingReason && !expanded && (
                <Note tone="muted">{blockingReason}</Note>
            )}

            {joinKeyErrors.map((error) => (
                <Note key={error.kind} tone="warn">
                    {error.message}
                </Note>
            ))}

            {sourcesWithoutValues.map((sourceId) => {

                const isPrimary = handleByName[sourceId] === PRIMARY_SOURCE_ID;
                const emptyLabel = isPrimary ? thisQuery : otherQuery;
                const otherLabel = isPrimary ? otherQuery : thisQuery;
                return (
                    <Note key={`empty-${sourceId}`} tone="muted">
                        {emptyLabel}<ShuziBiText i18nKey="lightdash:ui_s_columns_are_blank_on_every_row_its_query_returned_no_rows_matching_ed345ab7" /> {otherLabel} <ShuziBiText i18nKey="lightdash:ui_on_09b629c8" />{' '}
                        {joinFieldLabel}.
                    </Note>
                );
            })}

            {!isIncomplete &&
                fanOut.map(({ sourceId, fields }) => {
                    const splitLabel =
                        sourceId === PRIMARY_SOURCE_ID
                            ? primaryExploreLabel
                            : additionalExploreLabel;
                    const otherSourceId =
                        sourceId === PRIMARY_SOURCE_ID
                            ? additionalSourceId
                            : PRIMARY_SOURCE_ID;
                    const otherLabel =
                        sourceId === PRIMARY_SOURCE_ID
                            ? additionalExploreLabel
                            : primaryExploreLabel;
                    return (
                        <Note key={sourceId} tone="warn">
                            {splitLabel} <ShuziBiText i18nKey="lightdash:ui_is_split_by_583088ba" />{' '}
                            {fields.map(labelFor).join(' and ')}<ShuziBiText i18nKey="lightdash:ui_which_6d024b32" />{' '}
                            {otherLabel} <ShuziBiText i18nKey="lightdash:ui_does_not_have_merging_would_repeat_ad17fc33" />{' '}
                            {otherLabel}<ShuziBiText i18nKey="lightdash:ui_s_rows_once_per_value_remove_308c160d" />{' '}
                            {fields.length === 1 ? 'it' : 'them'}<ShuziBiText i18nKey="lightdash:ui_select_fe76da8f" />{' '}
                            {fields.length === 1 ? 'it' : 'them'} <ShuziBiText i18nKey="lightdash:ui_on_both_queries_and_join_on_2f1101cb" />{' '}
                            {fields.length === 1 ? 'it' : 'them'}<ShuziBiText i18nKey="lightdash:ui_or_af83ee02" />{' '}
                            {!readOnly && (
                                <Anchor
                                    component="button"
                                    type="button"
                                    size="xs"
                                    fw={600}
                                    onClick={() =>
                                        setRepeatValues(otherSourceId, true)
                                    }
                                > <ShuziBiText i18nKey="lightdash:ui_repeat_a857b3c0" /> {otherLabel}<ShuziBiText i18nKey="lightdash:ui_s_values_on_every_e81ebc52" />{' '}
                                    {splitLabel} <ShuziBiText i18nKey="lightdash:ui_row_8430f6db" /> </Anchor>
                            )}
                            .
                        </Note>
                    );
                })}



            {repeatValuesSourceIds
                .filter(
                    (sourceId) =>
                        sourceId === PRIMARY_SOURCE_ID ||
                        sourceId === additionalSourceId,
                )
                .map((sourceId) => {
                    const repeatingLabel =
                        sourceId === PRIMARY_SOURCE_ID
                            ? primaryExploreLabel
                            : additionalExploreLabel;
                    const otherLabel =
                        sourceId === PRIMARY_SOURCE_ID
                            ? additionalExploreLabel
                            : primaryExploreLabel;
                    return (
                        <Note key={`repeat-${sourceId}`} tone="muted">
                            {repeatingLabel}<ShuziBiText i18nKey="lightdash:ui_s_values_repeat_on_every_6655d113" />{' '}
                            {otherLabel} <ShuziBiText i18nKey="lightdash:ui_row_with_the_same_361c2194" /> {joinFieldLabel}<ShuziBiText i18nKey="lightdash:ui_its_columns_have_no_totals_here_60099c48" />{' '}
                            {!readOnly && (
                                <Anchor
                                    component="button"
                                    type="button"
                                    size="xs"
                                    fw={600}
                                    onClick={() =>
                                        setRepeatValues(sourceId, false)
                                    }
                                > <ShuziBiText i18nKey="lightdash:ui_stop_repeating_c68b03cc" /> </Anchor>
                            )}
                        </Note>
                    );
                })}

            {(runErrors ?? []).map((error) => (
                <Note key={`${error.kind}-${error.sourceId ?? ''}`} tone="warn">
                    {error.message}
                </Note>
            ))}

            {mergeError && (
                <Note tone="warn">
                    {mergeError.error?.message ?? 'Something went wrong'}
                </Note>
            )}
        </Box>
    );
};
