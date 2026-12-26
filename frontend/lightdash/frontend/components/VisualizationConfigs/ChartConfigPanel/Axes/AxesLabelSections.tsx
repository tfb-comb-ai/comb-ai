// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    CartesianSeriesType,
    getAxisName,
    getDateGroupLabel,
    getDateGroupLabelWithGranularity,
    getGranularityMapFromItems,
    getItemLabelWithoutTableName,
    getXAxisSort,
    isNumericItem,
    XAxisSort,
    type ItemsMap,
} from '@lightdash/common';
import {
    Checkbox,
    Group,
    SegmentedControl,
    Select,
    Stack,
    Switch,
    Text,
} from '@mantine/core';
import {
    IconChartBar,
    IconMinus,
    IconSortAscending,
    IconSortDescending,
    IconSwitchHorizontal,
    type Icon,
} from '@tabler/icons-react';
import { type FC } from 'react';
import { getAxisTypeFromField } from '../../../../hooks/echarts/useEchartsCartesianConfig';
import MantineIcon from '../../../common/MantineIcon';
import { NumberInput } from '../../../common/NumberInput';
import { isCartesianVisualizationConfig } from '../../../LightdashVisualization/types';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import { Config } from '../../common/Config';
import { LabelEditor } from '../../common/LabelEditor';
import { AxisMinInterval } from './AxisMinInterval';
import { AxisMinMax } from './AxisMinMax';

const XAxisSortSelectItem: FC<{
    icon: Icon;
    label: string;
    mirrorIcon?: boolean;
}> = ({ icon, label, mirrorIcon = false }) => (
    <Group gap="xs" wrap="nowrap">
        <MantineIcon
            style={mirrorIcon ? { transform: 'rotateY(180deg)' } : undefined}
            icon={icon}
        />
        <Text fz="xs">{label}</Text>
    </Group>
);

const DEFAULT_OFFSET_VALUE_FOR_MANUAL_RANGE_PERCENTAGE = '5';

type Props = {
    itemsMap: ItemsMap | undefined;
};

export const AxesLabelSections: FC<Props> = ({ itemsMap }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();

    if (!isCartesianVisualizationConfig(visualizationConfig)) return null;

    const granularityFields = Object.keys(getGranularityMapFromItems(itemsMap));

    const {
        dirtyLayout,
        dirtyEchartsConfig,
        setXAxisName,
        setYAxisName,
        setYMinValue,
        setYMaxValue,
        setYMinInterval,
        setXMinValue,
        setXMinInterval,
        setXMinOffsetValue,
        setXMaxValue,
        setXMaxOffsetValue,
        setXAxisSort,
        setXAxisLabelRotation,
        setScrollableChart,
        setXAxisTreatAsCategory,
        setDataZoomAnchor,
        setDataZoomItemCount,
        dirtyChartType,
    } = visualizationConfig.chartConfig;

    const xAxisField =
        itemsMap && dirtyLayout?.xField
            ? itemsMap[dirtyLayout?.xField]
            : undefined;

    const selectedAxisInSeries = Array.from(
        new Set(
            dirtyEchartsConfig?.series?.map(({ yAxisIndex }) => yAxisIndex),
        ),
    );
    const isAxisTheSameForAllSeries: boolean =
        selectedAxisInSeries.length === 1;
    const selectedAxisIndex = selectedAxisInSeries[0] || 0;

    const [showFirstAxisRange, showSecondAxisRange] = (
        dirtyEchartsConfig?.series || []
    ).reduce<[boolean, boolean]>(
        (acc, series) => {
            if (!itemsMap) return acc;
            const seriesField = itemsMap[series.encode.yRef.field];
            if (isNumericItem(seriesField)) {
                acc[series.yAxisIndex || 0] = true;
            }
            return acc;
        },
        [false, false],
    );



    const canTreatXAxisAsCategory =
        isNumericItem(xAxisField) && !dirtyLayout?.flipAxes;
    const treatXAxisAsCategory =
        canTreatXAxisAsCategory &&
        !!dirtyEchartsConfig?.xAxis?.[0]?.treatAsCategory;
    const isXAxisCategory =
        getAxisTypeFromField(xAxisField) === 'category' || treatXAxisAsCategory;

    const canSortByBarTotals =
        dirtyChartType === CartesianSeriesType.BAR && isXAxisCategory;

    const xAxisSortOptions = [
        { value: XAxisSort.DEFAULT, label: shuziBiTranslate("lightdash:native_filters_summary_default"), icon: IconMinus },
        {
            value: XAxisSort.DEFAULT_REVERSED,
            label: shuziBiTranslate("lightdash:ui_default_reversed_a1c7dc99"),
            icon: IconSwitchHorizontal,
        },
        {
            value: XAxisSort.ASCENDING,
            label: shuziBiTranslate("lightdash:perspective_ascending"),
            icon: IconSortAscending,
        },
        {
            value: XAxisSort.DESCENDING,
            label: shuziBiTranslate("lightdash:perspective_descending"),
            icon: IconSortDescending,
        },
        {
            value: XAxisSort.BAR_TOTALS_ASCENDING,
            label: shuziBiTranslate("lightdash:ui_bars_ascending_34ad4109"),
            icon: IconChartBar,
            disabled: !canSortByBarTotals,
        },
        {
            value: XAxisSort.BAR_TOTALS_DESCENDING,
            label: shuziBiTranslate("lightdash:ui_bars_descending_5834674e"),
            icon: IconChartBar,
            mirrorIcon: true,
            disabled: !canSortByBarTotals,
        },
    ];

    return (
        <>
            <Config>
                <Config.Section>
                    <Config.Heading>{shuziBiTranslate("lightdash:template_2be984ea566f", {v0: String((dirtyLayout?.flipAxes ? 'Y' : 'X'))})}</Config.Heading>
                    <LabelEditor
                        value={dirtyEchartsConfig?.xAxis?.[0]?.name ?? ''}
                        placeholder={
                            (xAxisField &&
                                (getDateGroupLabelWithGranularity(xAxisField) ||
                                    getDateGroupLabel(xAxisField) ||
                                    getItemLabelWithoutTableName(
                                        xAxisField,
                                    ))) ||
                            'Enter axis label'
                        }
                        fields={granularityFields}
                        onChange={(value) => setXAxisName(value)}
                    />

                    {canTreatXAxisAsCategory && (
                        <Switch
                            size="xs"
                            label={shuziBiTranslate("lightdash:ui_treat_as_category_c79ad734")}
                            description={shuziBiTranslate("lightdash:ui_space_values_evenly_instead_of_on_a_continuous_scale_55febbea")}
                            checked={treatXAxisAsCategory}
                            onChange={(e) =>
                                setXAxisTreatAsCategory(e.currentTarget.checked)
                            }
                        />
                    )}

                    {isNumericItem(xAxisField) && !treatXAxisAsCategory && (
                        <AxisMinMax
                            label={shuziBiTranslate("lightdash:template_e932ecc760e0", {v0: String((dirtyLayout?.flipAxes ? 'y' : 'x'))})}
                            min={dirtyEchartsConfig?.xAxis?.[0]?.min}
                            max={dirtyEchartsConfig?.xAxis?.[0]?.max}
                            setMin={(newValue) => setXMinValue(0, newValue)}
                            setMax={(newValue) => setXMaxValue(0, newValue)}
                        />
                    )}

                    {isNumericItem(xAxisField) && !treatXAxisAsCategory && (
                        <AxisMinInterval
                            label={shuziBiTranslate("lightdash:ui_min_tick_interval_d1966c78")}
                            value={dirtyEchartsConfig?.xAxis?.[0]?.minInterval}
                            onChange={(newValue) =>
                                setXMinInterval(0, newValue)
                            }
                        />
                    )}

                    {canTreatXAxisAsCategory && !treatXAxisAsCategory && (
                        <>
                            <Switch
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_truncate_x_axis_c90e22cd")}
                                checked={
                                    dirtyEchartsConfig?.xAxis?.[0]
                                        ?.minOffset !== undefined ||
                                    dirtyEchartsConfig?.xAxis?.[0]
                                        ?.maxOffset !== undefined
                                }
                                onChange={(e) => {
                                    if (e.target.checked) {
                                        setXMaxOffsetValue(
                                            0,
                                            DEFAULT_OFFSET_VALUE_FOR_MANUAL_RANGE_PERCENTAGE,
                                        );
                                        setXMinOffsetValue(
                                            0,
                                            DEFAULT_OFFSET_VALUE_FOR_MANUAL_RANGE_PERCENTAGE,
                                        );
                                    } else {
                                        setXMaxOffsetValue(0, undefined);
                                        setXMinOffsetValue(0, undefined);
                                    }
                                }}
                            />
                        </>
                    )}
                    <Group gap="xs">
                        <Group gap="xs">
                            <Config.Label><ShuziBiText i18nKey="lightdash:ui_sort_f1165d1c" /></Config.Label>
                            <Select
                                size="xs"
                                allowDeselect={false}
                                value={getXAxisSort(
                                    dirtyEchartsConfig?.xAxis?.[0],
                                )}
                                onChange={(value) =>
                                    value && setXAxisSort(value as XAxisSort)
                                }
                                renderOption={({ option }) => {
                                    const sortOption = xAxisSortOptions.find(
                                        ({ value }) => value === option.value,
                                    );
                                    return sortOption ? (
                                        <XAxisSortSelectItem {...sortOption} />
                                    ) : (
                                        option.label
                                    );
                                }}
                                data={xAxisSortOptions}
                            />
                        </Group>
                        {!dirtyLayout?.flipAxes && (
                            <Group wrap="nowrap" gap="xs" align="baseline">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_rotation_d00afaa7" /></Config.Label>
                                <NumberInput
                                    size="xs"
                                    defaultValue={
                                        dirtyEchartsConfig?.xAxis?.[0].rotate ||
                                        0
                                    }
                                    min={0}
                                    max={90}
                                    step={15}
                                    maw={54}
                                    rightSection="°"
                                    onNumberChange={(value) =>
                                        setXAxisLabelRotation(value ?? 0)
                                    }
                                />
                            </Group>
                        )}
                    </Group>

                    {(isXAxisCategory || getAxisTypeFromField(xAxisField) === 'time') && ( // SHUZI-PATCH
                        <Stack gap="xs">
                            <Checkbox
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_enable_scrollable_chart_1c937ad8")}
                                checked={
                                    dirtyEchartsConfig?.xAxis?.[0]
                                        ?.enableDataZoom || false
                                }
                                onChange={(e) =>
                                    setScrollableChart(e.currentTarget.checked)
                                }
                            />
                            {dirtyEchartsConfig?.xAxis?.[0]?.enableDataZoom && (
                                <>
                                    <Group gap="xs">
                                        <Config.Label> <ShuziBiText i18nKey="lightdash:ui_initial_scroll_position_26604f7f" /> </Config.Label>
                                        <SegmentedControl
                                            size="xs"
                                            data={[
                                                {
                                                    label: shuziBiTranslate("lightdash:ui_start_5eb87a8b"),
                                                    value: 'start',
                                                },
                                                { label: shuziBiTranslate("lightdash:ui_end_38b17551"), value: 'end' },
                                            ]}
                                            value={
                                                dirtyEchartsConfig?.xAxis?.[0]
                                                    ?.dataZoomAnchor ?? 'start'
                                            }
                                            onChange={(value) =>
                                                setDataZoomAnchor(
                                                    value === 'end'
                                                        ? 'end'
                                                        : 'start',
                                                )
                                            }
                                        />
                                    </Group>
                                    <Group gap="xs">
                                        <Config.Label> <ShuziBiText i18nKey="lightdash:ui_visible_items_551d870d" /> </Config.Label>
                                        <NumberInput
                                            size="xs"
                                            maw={80}
                                            min={2}
                                            max={100}
                                            value={
                                                dirtyEchartsConfig?.xAxis?.[0]
                                                    ?.dataZoomItemCount ?? 10
                                            }
                                            onNumberChange={(value) => {
                                                if (value !== undefined)
                                                    setDataZoomItemCount(value);
                                            }}
                                        />
                                    </Group>
                                </>
                            )}
                        </Stack>
                    )}
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Config.Heading>{shuziBiTranslate("lightdash:template_446ad413f369", {v0: String((dirtyLayout?.flipAxes ? 'X' : 'Y')), v1: String((dirtyLayout?.flipAxes ? 'bottom' : 'left'))})}</Config.Heading>

                    <LabelEditor
                        value={dirtyEchartsConfig?.yAxis?.[0]?.name ?? ''}
                        placeholder={
                            getAxisName({
                                isAxisTheSameForAllSeries,
                                selectedAxisIndex,
                                axisReference: 'yRef',
                                axisIndex: 0,
                                series: dirtyEchartsConfig?.series,
                                itemsMap,
                            }) || 'Enter axis label'
                        }
                        fields={granularityFields}
                        onChange={(value) => setYAxisName(0, value)}
                    />
                    {showFirstAxisRange && (
                        <AxisMinMax
                            label={shuziBiTranslate("lightdash:template_e932ecc760e0", {v0: String((dirtyLayout?.flipAxes ? 'x' : 'y'))})}
                            min={dirtyEchartsConfig?.yAxis?.[0]?.min}
                            max={dirtyEchartsConfig?.yAxis?.[0]?.max}
                            setMin={(newValue) => setYMinValue(0, newValue)}
                            setMax={(newValue) => setYMaxValue(0, newValue)}
                        />
                    )}
                    {showFirstAxisRange && (
                        <AxisMinInterval
                            label={shuziBiTranslate("lightdash:ui_min_tick_interval_d1966c78")}
                            value={dirtyEchartsConfig?.yAxis?.[0]?.minInterval}
                            onChange={(newValue) =>
                                setYMinInterval(0, newValue)
                            }
                        />
                    )}
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Config.Heading>{shuziBiTranslate("lightdash:template_446ad413f369", {v0: String((dirtyLayout?.flipAxes ? 'X' : 'Y')), v1: String((dirtyLayout?.flipAxes ? 'top' : 'right'))})}</Config.Heading>

                    <LabelEditor
                        value={dirtyEchartsConfig?.yAxis?.[1]?.name ?? ''}
                        placeholder={
                            getAxisName({
                                isAxisTheSameForAllSeries,
                                selectedAxisIndex,
                                axisReference: 'yRef',
                                axisIndex: 1,
                                series: dirtyEchartsConfig?.series,
                                itemsMap,
                            }) || 'Enter axis label'
                        }
                        fields={granularityFields}
                        onChange={(value) => setYAxisName(1, value)}
                    />

                    {showSecondAxisRange && (
                        <AxisMinMax
                            label={shuziBiTranslate("lightdash:template_e932ecc760e0", {v0: String((dirtyLayout?.flipAxes ? 'x' : 'y'))})}
                            min={dirtyEchartsConfig?.yAxis?.[1]?.min}
                            max={dirtyEchartsConfig?.yAxis?.[1]?.max}
                            setMin={(newValue) => setYMinValue(1, newValue)}
                            setMax={(newValue) => setYMaxValue(1, newValue)}
                        />
                    )}
                    {showSecondAxisRange && (
                        <AxisMinInterval
                            label={shuziBiTranslate("lightdash:ui_min_tick_interval_d1966c78")}
                            value={dirtyEchartsConfig?.yAxis?.[1]?.minInterval}
                            onChange={(newValue) =>
                                setYMinInterval(1, newValue)
                            }
                        />
                    )}
                </Config.Section>
            </Config>
        </>
    );
};
