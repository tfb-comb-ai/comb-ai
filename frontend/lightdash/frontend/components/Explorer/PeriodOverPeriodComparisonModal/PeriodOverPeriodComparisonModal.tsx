// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    buildPopAdditionalMetric,
    getGranularityRank,
    getItemId,
    getPopPeriodLabel,
    hasPeriodOverPeriodAdditionalMetricWithConfig,
    isDimension,
    isSupportedPeriodOverPeriodGranularity,
    timeFrameConfigs,
    type Dimension,
    type ItemsMap,
    type Metric,
    type TimeFrames,
} from '@lightdash/common';
import { Group, Select, Stack, Text, Tooltip } from '@mantine/core';
import { IconTimelineEvent } from '@tabler/icons-react';
import { useCallback, useMemo, useState, type FC } from 'react';
import {
    explorerActions,
    selectAdditionalMetrics,
    selectDimensions,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import Callout from '../../common/Callout';
import MantineModal from '../../common/MantineModal';
import { NumberInput } from '../../common/NumberInput';

const PeriodOverPeriodComparisonModalContent: FC<{
    metric: Metric;
    itemsMap: ItemsMap;
}> = ({ metric, itemsMap }) => {
const shuziBiLocale = shuziBiUseLocale();

    const dispatch = useExplorerDispatch();
    const additionalMetrics = useExplorerSelector(selectAdditionalMetrics);

    const selectedDimensions = useExplorerSelector(selectDimensions);

    const allTimeDimensions = useMemo(() => {
        if (!itemsMap || !selectedDimensions) return [];

        return selectedDimensions
            .map((dimId) => itemsMap[dimId])
            .filter(
                (item): item is Dimension =>
                    isDimension(item) &&
                    !!item.timeInterval &&
                    isSupportedPeriodOverPeriodGranularity(item.timeInterval),
            );
    }, [itemsMap, selectedDimensions]);


    const finestRank = useMemo(() => {
        if (allTimeDimensions.length === 0) return Infinity;
        return Math.min(
            ...allTimeDimensions.map((dim) =>
                getGranularityRank(dim.timeInterval as TimeFrames),
            ),
        );
    }, [allTimeDimensions]);

    const selectData = useMemo(
        () =>
            allTimeDimensions.map((dim) => {
                const rank = getGranularityRank(dim.timeInterval as TimeFrames);
                const isCoarser = rank > finestRank;

                return {
                    value: getItemId(dim),
                    label: dim.label || dim.name,
                    disabled: isCoarser,
                };
            }),
        [allTimeDimensions, finestRank],
    );

    const renderSelectOption: React.ComponentProps<
        typeof Select
    >['renderOption'] = ({ option }) => {
        if (option.disabled) {
            return (
                <Tooltip
                    label={shuziBiTranslate("lightdash:ui_your_results_are_grouped_by_a_finer_time_period_039611e1")}
                    position="right"
                >
                    <Text size="sm" c="dimmed">
                        {option.label}
                    </Text>
                </Tooltip>
            );
        }
        return <Text size="sm">{option.label}</Text>;
    };

    const [chosenTimeDimensionId, setSelectedTimeDimensionId] = useState<
        string | null
    >(null);
    const eligibleTimeDimensions = selectData.filter(
        (option) => !option.disabled,
    );
    const singleTimeDimension =
        eligibleTimeDimensions.length === 1 ? eligibleTimeDimensions[0] : null;
    const selectedTimeDimensionId =
        singleTimeDimension?.value ?? chosenTimeDimensionId;
    const [periodOffset, setPeriodOffset] = useState<number>(1);

    const selectedDimensionObj = useMemo(() => {
        if (!selectedTimeDimensionId || !itemsMap) return null;
        const dim = itemsMap[selectedTimeDimensionId];
        return isDimension(dim) ? dim : null;
    }, [selectedTimeDimensionId, itemsMap]);

    const selectedGranularityLabel = useMemo(() => {
        if (!selectedDimensionObj?.timeInterval) return null;
        return (
            timeFrameConfigs[selectedDimensionObj.timeInterval]?.getLabel() ||
            null
        );
    }, [selectedDimensionObj]);

    const canConfigure = allTimeDimensions.length > 0;

    const selectedGranularity = useMemo(() => {
        const interval = selectedDimensionObj?.timeInterval;
        if (!interval) return null;
        if (!isSupportedPeriodOverPeriodGranularity(interval)) return null;
        return interval as TimeFrames;
    }, [selectedDimensionObj?.timeInterval]);

    const effectivePeriodOffset = useMemo(
        () => (periodOffset >= 1 ? periodOffset : 1),
        [periodOffset],
    );

    const timeDimensionId = useMemo(() => {
        if (!selectedDimensionObj) return null;
        return getItemId(selectedDimensionObj);
    }, [selectedDimensionObj]);

    const popAlreadyExists = useMemo(() => {
        if (!timeDimensionId || !selectedGranularity) return false;
        const baseMetricId = getItemId(metric);
        return hasPeriodOverPeriodAdditionalMetricWithConfig({
            additionalMetrics,
            baseMetricId,
            timeDimensionId,
            granularity: selectedGranularity,
            periodOffset: effectivePeriodOffset,
        });
    }, [
        additionalMetrics,
        effectivePeriodOffset,
        metric,
        selectedGranularity,
        timeDimensionId,
    ]);

    const closeModal = useCallback(() => {
        dispatch(
            explorerActions.togglePeriodOverPeriodComparisonModal(undefined),
        );
    }, [dispatch]);

    const handleAddComparison = useCallback(() => {
        if (!selectedDimensionObj || !timeDimensionId || !selectedGranularity)
            return;
        if (popAlreadyExists) return;

        const { additionalMetric } = buildPopAdditionalMetric({
            metric,
            timeDimensionId,
            granularity: selectedGranularity,
            periodOffset: effectivePeriodOffset,
        });
        dispatch(explorerActions.addAdditionalMetric(additionalMetric));

        dispatch(explorerActions.requestQueryExecution());
        dispatch(
            explorerActions.togglePeriodOverPeriodComparisonModal(undefined),
        );
    }, [
        dispatch,
        effectivePeriodOffset,
        popAlreadyExists,
        selectedDimensionObj,
        selectedGranularity,
        timeDimensionId,
        metric,
    ]);

    return (
        <MantineModal
            opened
            onClose={closeModal}
            title={shuziBiTranslate("lightdash:ui_add_period_comparison_bd02c393")}
            confirmLabel="Add comparison"
            onConfirm={handleAddComparison}
            confirmDisabled={
                !selectedDimensionObj ||
                !timeDimensionId ||
                !selectedGranularity ||
                popAlreadyExists
            }
            icon={IconTimelineEvent}
        >
            <Stack>
                {selectedGranularity && timeDimensionId && popAlreadyExists ? (
                    <Callout
                        variant="warning"
                        title={shuziBiTranslate("lightdash:ui_this_comparison_already_exists_a96f6509")}
                    > <ShuziBiText i18nKey="lightdash:ui_a_period_comparison_with_the_same_time_dimension_and_offset_already_exists_for_this_metric_choose_a_different_time_dimension_or_offset_52a519fa" /> </Callout>
                ) : null}
                {singleTimeDimension ? (
                    <Stack gap={4}>
                        <Text size="sm" fw={500}> <ShuziBiText i18nKey="lightdash:ui_time_dimension_92cb6c89" /> </Text>
                        <Text size="sm">{singleTimeDimension.label}</Text>
                    </Stack>
                ) : (
                    <Select
                        label={shuziBiTranslate("lightdash:ui_time_dimension_92cb6c89")}
                        placeholder={
                            canConfigure
                                ? 'Select time dimension'
                                : 'Add a time dimension to enable comparison'
                        }
                        data={selectData}
                        value={selectedTimeDimensionId}
                        onChange={setSelectedTimeDimensionId}
                        disabled={!canConfigure}
                        renderOption={renderSelectOption}
                        searchable
                        clearable
                    />
                )}

                <Group gap="xs" align="center">
                    <NumberInput
                        label={shuziBiTranslate("lightdash:ui_offset_5ea6cfe6")}
                        min={1}
                        value={periodOffset}
                        onChange={(value) =>
                            setPeriodOffset(
                                typeof value === 'number' ? value : 1,
                            )
                        }
                        w={120}
                    />
                    <Text size="sm" c="dimmed" mt="lg">
                        {selectedGranularityLabel
                            ? `${selectedGranularityLabel} granularity`
                            : 'Granularity derived from dimension'}
                    </Text>
                </Group>

                {selectedGranularity && timeDimensionId ? (
                    <Text size="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_this_will_create_fbad973f" />{' '}
                        <Text span fw={600}>
                            {metric.label}{' '}
                            {`(${getPopPeriodLabel(
                                selectedGranularity,
                                effectivePeriodOffset,
                            )})`}
                        </Text>
                    </Text>
                ) : null}
            </Stack>
        </MantineModal>
    );
};

export const PeriodOverPeriodComparisonModal: FC = () => {
    const { isOpen, metric, itemsMap } = useExplorerSelector(
        (state) => state.explorer.modals.periodOverPeriodComparison,
    );

    if (!isOpen || !metric || !itemsMap) return null;

    return (
        <PeriodOverPeriodComparisonModalContent
            metric={metric}
            itemsMap={itemsMap}
        />
    );
};
