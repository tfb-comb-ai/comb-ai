// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    applyCustomFormat,
    CustomFormatType,
    friendlyName,
    getItemId,
    MetricType,
    type CustomSqlDimension,
    type Dimension,
} from '@lightdash/common';
import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMemo, type FC } from 'react';
import {
    explorerActions,
    selectAdditionalMetrics,
    selectMetricQuery,
    selectTableName,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../../../features/explorer/store';
import useToaster from '../../../../../hooks/toaster/useToaster';
import { useExplore } from '../../../../../hooks/useExplore';
import useTracking from '../../../../../providers/Tracking/useTracking';
import { EventName } from '../../../../../types/Events';
import { NumberInput } from '../../../../common/NumberInput';
import {
    buildNewAdditionalMetric,
    getCustomMetricLabelError,
    getInheritedCustomMetricFormat,
} from '../../../CustomMetricModal/utils';
import { describeCustomFormat } from '../../../FormatForm/getFormatSummary';
import { MetricTypeBadge } from '../ItemDetailPreview';

type Props = {
    item: Dimension | CustomSqlDimension;
    type: MetricType;
    onClose: () => void;
};

const SAMPLE_VALUE = 1234.567;
const SAMPLE_RATIO = 0.1234;

const CustomMetricQuickCreate: FC<Props> = ({ item, type, onClose }) => {
const shuziBiLocale = shuziBiUseLocale();

    const dispatch = useExplorerDispatch();
    const additionalMetrics = useExplorerSelector(selectAdditionalMetrics);
    const metricQuery = useExplorerSelector(selectMetricQuery);
    const tableName = useExplorerSelector(selectTableName);
    const { data: exploreData } = useExplore(tableName);
    const { showToastSuccess } = useToaster();
    const { track } = useTracking();

    const sourceLabel = 'label' in item ? item.label : item.name;

    const inheritedFormat = useMemo(
        () =>
            getInheritedCustomMetricFormat(
                item,
                type,
                metricQuery.dimensionOverrides?.[getItemId(item)]
                    ?.formatOptions,
            ),
        [item, metricQuery.dimensionOverrides, type],
    );

    const formatSample = useMemo(() => {
        if (!inheritedFormat) return null;
        const sample =
            inheritedFormat.type === CustomFormatType.PERCENT
                ? SAMPLE_RATIO
                : SAMPLE_VALUE;
        return applyCustomFormat(sample, inheritedFormat);
    }, [inheritedFormat]);

    const form = useForm({
        validateInputOnChange: true,
        initialValues: {
            label: shuziBiTranslate("lightdash:template_64f930232400", {v0: String(friendlyName(type)), v1: String(sourceLabel)}),
            percentile: 50,
        },
        validate: {
            label: (label) =>
                !label
                    ? 'Label is required'
                    : getCustomMetricLabelError({
                          label,
                          item,
                          isEditing: false,
                          exploreData,
                          additionalMetrics,
                      }),
            percentile: (percentile) =>
                percentile < 0 || percentile > 100
                    ? 'Percentile must be a number between 0 and 100'
                    : null,
        },
    });

    const handleSubmit = form.onSubmit(({ label, percentile }) => {
        dispatch(
            explorerActions.addAdditionalMetric(
                buildNewAdditionalMetric({
                    item,
                    type,
                    customMetricLabel: label,
                    customMetricFiltersWithIds: [],
                    exploreData,
                    percentile,
                    formatOptions: inheritedFormat,
                }),
            ),
        );
        track({ name: EventName.ADD_CUSTOM_METRIC_CLICKED });
        showToastSuccess({ title: shuziBiTranslate("lightdash:ui_custom_metric_added_successfully_2360c67e") });
        onClose();
    });

    const handleMoreOptions = () => {
        dispatch(
            explorerActions.toggleAdditionalMetricModal({
                type,
                item,
                isEditing: false,
                label: form.values.label,
            }),
        );
        onClose();
    };

    return (
        <form onSubmit={handleSubmit}>
            <Stack gap="sm">
                <Group justify="space-between" gap="xs" wrap="nowrap">
                    <Text fz="sm" fw={600}> <ShuziBiText i18nKey="lightdash:ui_new_custom_metric_60838d87" /> </Text>
                    <MetricTypeBadge type={type} />
                </Group>
                <TextInput
                    label={shuziBiTranslate("lightdash:ui_label_cf667fec")}
                    size="sm"
                    data-autofocus
                    onFocus={(e) => e.currentTarget.select()}
                    {...form.getInputProps('label')}
                />
                {type === MetricType.PERCENTILE && (
                    <NumberInput
                        label={shuziBiTranslate("lightdash:ui_percentile_31b1cb9d")}
                        size="sm"
                        w={100}
                        min={0}
                        max={100}
                        decimalScale={2}
                        {...form.getInputProps('percentile')}
                    />
                )}
                {inheritedFormat && formatSample !== null && (
                    <Group
                        gap="xs"
                        wrap="nowrap"
                        data-testid="quick-create-format"
                    >
                        <Text fz="xs" c="dimmed" flex="0 0 auto"> <ShuziBiText i18nKey="lightdash:ui_format_d91677e9" /> </Text>
                        <Text fz="xs" truncate flex={1}>
                            {describeCustomFormat(inheritedFormat)}
                        </Text>
                        <Text fz="xs" c="dimmed" flex="0 0 auto">
                            {formatSample}
                        </Text>
                    </Group>
                )}
                <Group justify="space-between" gap="xs">
                    <Button
                        variant="subtle"
                        size="compact-sm"
                        onClick={handleMoreOptions}
                    > <ShuziBiText i18nKey="lightdash:ui_more_options_4652c46e" /> </Button>
                    <Button type="submit" size="sm" disabled={!form.isValid()}> <ShuziBiText i18nKey="lightdash:ui_create_887ae5cd" /> </Button>
                </Group>
            </Stack>
        </form>
    );
};

export default CustomMetricQuickCreate;
