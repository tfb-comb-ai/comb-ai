// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getFieldRef,
    isField,
    isPivotReferenceWithValues,
    type CompiledDimension,
    type CustomDimension,
    type EchartsLegend,
    type Field,
    type LegendPlacement,
    type Series,
    type TableCalculation,
} from '@lightdash/common';
import {
    Collapse,
    Group,
    Loader,
    Stack,
    SegmentedControl,
    Switch,
} from '@mantine/core';
import { useDebouncedCallback } from '@mantine/hooks';
import { lazy, Suspense, useMemo, useState, type FC } from 'react';
import { useToggle } from 'react-use';
import { useProjectUuid } from '../../../../hooks/useProjectUuid';
import UnitInput from '../../../common/UnitInput';
import { isCartesianVisualizationConfig } from '../../../LightdashVisualization/types';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import { Config } from '../../common/Config';
import { UnitInputsGrid } from '../common/UnitInputsGrid';
import classes from './Legend.module.css';
import { ReferenceLines } from './ReferenceLines';
import { TooltipSortConfig } from './TooltipSortConfig';


const TooltipConfig = lazy(() =>
    import('./TooltipConfig').then((module) => ({
        default: module.TooltipConfig,
    })),
);

enum Positions {
    Left = 'left',
    Right = 'right',
    Top = 'top',
    Bottom = 'bottom',
}

type MarginConfigurationProps = {
    legendConfig: EchartsLegend;
    handleChange: (prop: string, newValue: string | undefined) => void;
};

type LegendAreaWidthInputProps = {

    initialValue: string;

    onCommit: (value: string) => void;
};

const LegendAreaWidthInput: FC<LegendAreaWidthInputProps> = ({
    initialValue,
    onCommit,
}) => {
    const [value, setValue] = useState(initialValue);
    const debouncedOnCommit = useDebouncedCallback(onCommit, 300);

    return (
        <UnitInput
            size="xs"
            w={80}
            name="legendAreaWidth"
            units={['%', 'px']}
            value={value}
            defaultValue={initialValue}
            onChange={(next) => {
                const v = next ?? '';
                setValue(v);
                if (v) debouncedOnCommit(v);
            }}
        />
    );
};

const PositionConfiguration: FC<MarginConfigurationProps> = ({
    legendConfig,
    handleChange,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const hasPositionConfigChanged = (
        config: MarginConfigurationProps['legendConfig'],
    ) => {
        const positionValues = Object.values(Positions);

        return Object.keys(config).some((key) =>
            positionValues.includes(key as Positions),
        );
    };

    const [isAutoPosition, toggleAuto] = useToggle(
        !hasPositionConfigChanged(legendConfig),
    );

    const defaultConfig = {
        top: 'auto',
        left: 'auto',
        right: 'auto',
        bottom: 'auto',
    };

    return (
        <Config>
            <Config.Section>
                <Switch
                    size="xs"
                    labelPosition="left"
                    label={shuziBiTranslate("lightdash:template_ce9c2b1d3bee")}
                    checked={!isAutoPosition}
                    onChange={toggleAuto}
                    classNames={{
                        label: classes.leftPositionedSwitchLabel,
                    }}
                />

                {!isAutoPosition && (
                    <UnitInputsGrid
                        centerLabel="Position"
                        config={legendConfig}
                        onChange={(position, newValue) =>
                            handleChange(position, newValue)
                        }
                        defaultConfig={defaultConfig}
                    />
                )}
            </Config.Section>
        </Config>
    );
};

type Props = {
    items: (Field | TableCalculation | CompiledDimension | CustomDimension)[];
};

export const Legend: FC<Props> = ({ items }) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();

    const { visualizationConfig } = useVisualizationContext();




    const autocompleteFieldsTooltip = useMemo(() => {
        if (!isCartesianVisualizationConfig(visualizationConfig)) return [];

        const { dirtyEchartsConfig: echartsConfig } =
            visualizationConfig.chartConfig;

        const allEncodes: Series['encode'][] =
            echartsConfig?.series?.map((serie) => serie.encode) ?? [];

        const hasPivot = allEncodes.some((serie) =>
            isPivotReferenceWithValues(serie.yRef),
        );
        if (!hasPivot)
            return items.map((item) =>
                isField(item)
                    ? getFieldRef(item).replace(/\./g, '_')
                    : item.name,
            );

        const fieldSet = allEncodes.reduce<Set<string>>((acc, encode) => {
            acc.add(encode.xRef.field);
            if (encode.yRef.pivotValues !== undefined) {

                acc.add(encode.yRef.field);

                encode.yRef.pivotValues.forEach((pivotValue) => {
                    acc.add(
                        `${encode.yRef.field}.${pivotValue.field}.${pivotValue.value}`,
                    );
                });
            } else {
                acc.add(encode.yRef.field);
            }
            return acc;
        }, new Set<string>());

        return [...fieldSet];
    }, [visualizationConfig, items]);
    if (!isCartesianVisualizationConfig(visualizationConfig)) return null;

    const { dirtyEchartsConfig, setLegend, setGrid } =
        visualizationConfig.chartConfig;

    const legendConfig = dirtyEchartsConfig?.legend ?? {};

    const handleChange = (
        prop: string,
        newValue: string | boolean | undefined,
    ) => {
        const newState = { ...legendConfig, [prop]: newValue };
        setLegend(newState);
        return newState;
    };

    const showDefault = (dirtyEchartsConfig?.series || []).length > 1;
    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Group gap="xs" align="center">
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_legend_c1c6b690" /></Config.Heading>
                        <Switch
                            size="xs"
                            checked={legendConfig.show ?? showDefault}
                            onChange={(e) =>
                                handleChange('show', e.currentTarget.checked)
                            }
                        />
                    </Group>

                    <Collapse expanded={legendConfig.show ?? showDefault}>
                        <Stack gap="xs">
                            <Group gap="xs">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_placement_ca2af7ad" /></Config.Label>
                                <SegmentedControl
                                    size="xs"
                                    name="placement"
                                    value={legendConfig.placement ?? 'custom'}
                                    onChange={(val) =>
                                        handleChange(
                                            'placement',
                                            val as LegendPlacement,
                                        )
                                    }
                                    data={[
                                        {
                                            label: shuziBiTranslate("lightdash:ui_chart_area_b1a814e9"),
                                            value: 'custom',
                                        },
                                        {
                                            label: shuziBiTranslate("lightdash:ui_outside_right_724e96d1"),
                                            value: 'outsideRight',
                                        },
                                        {
                                            label: shuziBiTranslate("lightdash:ui_outside_left_f25d9052"),
                                            value: 'outsideLeft',
                                        },
                                    ]}
                                />
                            </Group>
                            {(legendConfig.placement ?? 'custom') ===
                                'custom' && (
                                <>
                                    <Group gap="xs">
                                        <Config.Label> <ShuziBiText i18nKey="lightdash:ui_scroll_behavior_75880093" /> </Config.Label>
                                        <SegmentedControl
                                            size="xs"
                                            value={
                                                dirtyEchartsConfig?.legend
                                                    ?.type ?? 'scroll'
                                            }
                                            data={[
                                                {
                                                    label: shuziBiTranslate("lightdash:ui_scroll_eabb3bb5"),
                                                    value: 'scroll',
                                                },
                                                {
                                                    label: shuziBiTranslate("lightdash:ui_wrap_0c087fe3"),
                                                    value: 'plain',
                                                },
                                            ]}
                                            onChange={(value) =>
                                                handleChange('type', value)
                                            }
                                        />
                                    </Group>
                                    <Group gap="xs">
                                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_orientation_b01c4a81" /></Config.Label>
                                        <SegmentedControl
                                            size="xs"
                                            name="orient"
                                            value={
                                                legendConfig.orient ??
                                                'horizontal'
                                            }
                                            onChange={(val) =>
                                                handleChange('orient', val)
                                            }
                                            data={[
                                                {
                                                    label: shuziBiTranslate("lightdash:ui_horizontal_1c5e079e"),
                                                    value: 'horizontal',
                                                },
                                                {
                                                    label: shuziBiTranslate("lightdash:ui_vertical_510016ca"),
                                                    value: 'vertical',
                                                },
                                            ]}
                                        />
                                    </Group>
                                    <PositionConfiguration
                                        legendConfig={legendConfig}
                                        handleChange={handleChange}
                                    />
                                </>
                            )}
                            {(legendConfig.placement === 'outsideRight' ||
                                legendConfig.placement === 'outsideLeft') && (
                                <Group gap="xs">
                                    <Config.Label> <ShuziBiText i18nKey="lightdash:ui_legend_area_width_d21bd3ed" /> </Config.Label>
                                    <LegendAreaWidthInput
                                        key={legendConfig.placement}
                                        initialValue={
                                            (legendConfig.placement ===
                                            'outsideRight'
                                                ? dirtyEchartsConfig?.grid
                                                      ?.right
                                                : dirtyEchartsConfig?.grid
                                                      ?.left) || '25%'
                                        }
                                        onCommit={(value) => {
                                            const gridSide =
                                                legendConfig.placement ===
                                                'outsideRight'
                                                    ? 'right'
                                                    : 'left';
                                            setGrid({
                                                ...(dirtyEchartsConfig?.grid ??
                                                    {}),
                                                [gridSide]: value,
                                            });
                                        }}
                                    />
                                </Group>
                            )}
                        </Stack>
                    </Collapse>
                </Config.Section>
            </Config>
            {projectUuid && (
                <ReferenceLines items={items} projectUuid={projectUuid} />
            )}
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_tooltips_29b8a78e" /></Config.Heading>
                    <TooltipSortConfig />
                    {projectUuid && (
                        <Suspense fallback={<Loader size="sm" />}>
                            <TooltipConfig fields={autocompleteFieldsTooltip} />
                        </Suspense>
                    )}
                </Config.Section>
            </Config>
        </Stack>
    );
};
