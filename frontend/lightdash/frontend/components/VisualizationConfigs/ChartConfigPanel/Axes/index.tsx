// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { CartesianSeriesType, type ItemsMap } from '@lightdash/common';
import { Button, Checkbox, Group, Stack } from '@mantine/core';
import { type FC } from 'react';
import { NumberInput } from '../../../common/NumberInput';
import { isCartesianVisualizationConfig } from '../../../LightdashVisualization/types';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import { Config } from '../../common/Config';
import { AxesLabelSections } from './AxesLabelSections';

type Props = {
    itemsMap: ItemsMap | undefined;
};

export const Axes: FC<Props> = ({ itemsMap }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();

    if (!isCartesianVisualizationConfig(visualizationConfig)) return null;

    const {
        dirtyLayout,
        dirtyEchartsConfig,
        setShowGridX,
        setShowGridY,
        setShowXAxis,
        setShowLeftYAxis,
        setShowRightYAxis,
        setShowAxisTicks,
        setConnectNulls,
        setAxisLabelFontSize,
        setAxisTitleFontSize,
        dirtyChartType,
    } = visualizationConfig.chartConfig;

    const showXAxis =
        dirtyLayout?.showXAxis !== undefined ? dirtyLayout?.showXAxis : true;

    const legacyShowYAxis =
        dirtyLayout?.showYAxis !== undefined ? dirtyLayout?.showYAxis : true;
    const showLeftYAxis =
        dirtyLayout?.showLeftYAxis !== undefined
            ? dirtyLayout?.showLeftYAxis
            : legacyShowYAxis;
    const showRightYAxis =
        dirtyLayout?.showRightYAxis !== undefined
            ? dirtyLayout?.showRightYAxis
            : legacyShowYAxis;

    const hasSeriesOnLeftAxis = (dirtyEchartsConfig?.series || []).some(
        (series) => (series.yAxisIndex || 0) === 0,
    );
    const hasSeriesOnRightAxis = (dirtyEchartsConfig?.series || []).some(
        (series) => series.yAxisIndex === 1,
    );

    const hasPrimaryYAxis = !dirtyLayout?.flipAxes && hasSeriesOnLeftAxis;
    const hasSecondaryYAxis = !dirtyLayout?.flipAxes && hasSeriesOnRightAxis;

    return (
        <Stack>
            <AxesLabelSections itemsMap={itemsMap} />

            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_show_grid_0ba4fa49" /></Config.Heading>

                    <Stack gap="xs">
                        <Checkbox
                            size="xs"
                            label={`${dirtyLayout?.flipAxes ? 'Y' : 'X'}-axis`}
                            checked={!!dirtyLayout?.showGridX}
                            onChange={() => {
                                setShowGridX(!dirtyLayout?.showGridX);
                            }}
                        />

                        <Checkbox
                            size="xs"
                            label={`${dirtyLayout?.flipAxes ? 'X' : 'Y'}-axis`}
                            checked={
                                dirtyLayout?.showGridY !== undefined
                                    ? dirtyLayout?.showGridY
                                    : true
                            }
                            onChange={() => {
                                setShowGridY(
                                    dirtyLayout?.showGridY !== undefined
                                        ? !dirtyLayout?.showGridY
                                        : false,
                                );
                            }}
                        />
                    </Stack>
                </Config.Section>
            </Config>
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_show_axis_a08ba584" /></Config.Heading>

                    <Stack gap="xs">
                        <Checkbox
                            size="xs"
                            label={`${dirtyLayout?.flipAxes ? 'Y' : 'X'}-axis`}
                            checked={
                                dirtyLayout?.flipAxes
                                    ? showLeftYAxis
                                    : showXAxis
                            }
                            onChange={() => {
                                if (dirtyLayout?.flipAxes) {
                                    setShowLeftYAxis(!showLeftYAxis);
                                } else {
                                    setShowXAxis(!showXAxis);
                                }
                            }}
                        />
                        {(dirtyLayout?.flipAxes || hasPrimaryYAxis) && (
                            <Checkbox
                                size="xs"
                                label={
                                    dirtyLayout?.flipAxes
                                        ? shuziBiTranslate("lightdash:ui_x_axis_cc05996a")
                                        : 'Left Y-axis'
                                }
                                checked={
                                    dirtyLayout?.flipAxes
                                        ? showXAxis
                                        : showLeftYAxis
                                }
                                onChange={() => {
                                    if (dirtyLayout?.flipAxes) {
                                        setShowXAxis(!showXAxis);
                                    } else {
                                        setShowLeftYAxis(!showLeftYAxis);
                                    }
                                }}
                            />
                        )}
                        {hasSecondaryYAxis && (
                            <Checkbox
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_right_y_axis_05b0db6e")}
                                checked={showRightYAxis}
                                onChange={() => {
                                    setShowRightYAxis(!showRightYAxis);
                                }}
                            />
                        )}
                    </Stack>
                </Config.Section>
            </Config>
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_show_tick_lines_5e462793" /></Config.Heading>
                    <Checkbox
                        size="xs"
                        label={shuziBiTranslate("lightdash:ui_show_tick_lines_on_axes_ef5cfa2c")}
                        checked={!!dirtyEchartsConfig?.showAxisTicks}
                        onChange={(e) => {
                            setShowAxisTicks(e.currentTarget.checked);
                        }}
                    />
                </Config.Section>
            </Config>
            {(dirtyChartType === CartesianSeriesType.LINE ||
                dirtyChartType === CartesianSeriesType.AREA) && (
                <Config>
                    <Config.Section>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_connect_nulls_f408fc35" /></Config.Heading>
                        <Checkbox
                            size="xs"
                            label={shuziBiTranslate("lightdash:ui_connect_null_values_in_line_series_62f75d73")}
                            checked={
                                dirtyLayout?.connectNulls !== undefined
                                    ? dirtyLayout.connectNulls
                                    : true
                            }
                            onChange={(e) => {
                                setConnectNulls(e.currentTarget.checked);
                            }}
                        />
                    </Config.Section>
                </Config>
            )}
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_tick_label_size_px_63495e3c" /></Config.Heading>
                    <Group gap="xs">
                        <NumberInput
                            size="xs"
                            value={
                                dirtyEchartsConfig?.axisLabelFontSize ?? 11.5
                            }
                            min={8}
                            max={24}
                            step={0.5}
                            decimalScale={1}
                            fixedDecimalScale
                            maw={60}
                            onNumberChange={setAxisLabelFontSize}
                        />
                        {dirtyEchartsConfig?.axisLabelFontSize !==
                            undefined && (
                            <Button
                                variant="subtle"
                                size="xs"
                                onClick={() => setAxisLabelFontSize(undefined)}
                            > <ShuziBiText i18nKey="lightdash:ui_reset_915c9049" /> </Button>
                        )}
                    </Group>
                </Config.Section>
            </Config>
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_axis_title_size_px_c5d5bdd5" /></Config.Heading>
                    <Group gap="xs">
                        <NumberInput
                            size="xs"
                            value={dirtyEchartsConfig?.axisTitleFontSize ?? 12}
                            min={8}
                            max={24}
                            step={0.5}
                            decimalScale={1}
                            fixedDecimalScale
                            maw={60}
                            onNumberChange={setAxisTitleFontSize}
                        />
                        {dirtyEchartsConfig?.axisTitleFontSize !==
                            undefined && (
                            <Button
                                variant="subtle"
                                size="xs"
                                onClick={() => setAxisTitleFontSize(undefined)}
                            > <ShuziBiText i18nKey="lightdash:ui_reset_915c9049" /> </Button>
                        )}
                    </Group>
                </Config.Section>
            </Config>
        </Stack>
    );
};
