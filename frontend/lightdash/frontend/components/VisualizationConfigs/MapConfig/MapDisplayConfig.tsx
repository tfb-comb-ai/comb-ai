// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ECHARTS_DEFAULT_COLORS,
    getItemId,
    isCustomDimension,
    isDimension,
    isMetric,
    isNumericItem,
    isTableCalculation,
    MapChartType,
    MapHexbinAggregation,
    MapHexbinSizingMode,
    MapHexbinValueBasis,
    MapTileBackground,
} from '@lightdash/common';
import {
    ActionIcon,
    Box,
    Collapse,
    Group,
    RangeSlider,
    ScrollArea,
    Select,
    SegmentedControl,
    Slider,
    Stack,
    Switch,
    Text,
} from '@mantine/core';
import { useHover } from '@mantine/hooks';
import { IconPlus, IconX } from '@tabler/icons-react';
import debounce from 'lodash/debounce';
import { memo, useEffect, useMemo, useRef, useState, type FC } from 'react';
import { DEFAULT_MAP_COLORS } from '../../../hooks/useMapChartConfig';
import FieldSelect from '../../common/FieldSelect';
import GradientBar from '../../common/GradientBar';
import { isMapVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import {
    DEFAULT_FIXED_RESOLUTION,
    HEXBIN_SIZE_PRESETS,
} from '../../SimpleMap/hexbin/zoomToResolution';
import ColorSelector from '../ColorSelector';
import { Config } from '../common/Config';

const findPresetIdxByResolution = (resolution: number): number => {
    const idx = HEXBIN_SIZE_PRESETS.findIndex(
        (p) => p.resolution === resolution,
    );
    if (idx >= 0) return idx;
    const fallback = HEXBIN_SIZE_PRESETS.findIndex(
        (p) => p.resolution === DEFAULT_FIXED_RESOLUTION,
    );
    return fallback >= 0 ? fallback : 0;
};

type HexbinSizeSliderProps = {
    storedResolution: number;
    onCommit: (resolution: number) => void;
};










const HexbinSizeSlider: FC<HexbinSizeSliderProps> = ({
    storedResolution,
    onCommit,
}) => {
    const [draftIdx, setDraftIdx] = useState<number>(() =>
        findPresetIdxByResolution(storedResolution),
    );

    return (
        <>
            <Text size="xs" mt="sm"> <ShuziBiText i18nKey="lightdash:ui_cell_scale_aeb8696e" /> {HEXBIN_SIZE_PRESETS[draftIdx]?.label}
            </Text>
            <Slider
                min={0}
                max={HEXBIN_SIZE_PRESETS.length - 1}
                step={1}
                value={draftIdx}
                onChange={setDraftIdx}
                onChangeEnd={(idx) =>
                    onCommit(HEXBIN_SIZE_PRESETS[idx].resolution)
                }
                label={(idx) => HEXBIN_SIZE_PRESETS[idx]?.label}
                marks={HEXBIN_SIZE_PRESETS.map((_, i) => ({ value: i }))}
                mb="md"
            />
        </>
    );
};

type ColorItemProps = {
    color: string;
    label: string;
    canRemove: boolean;
    onColorChange: (color: string) => void;
    onRemove: () => void;
};

const ColorItem: FC<ColorItemProps> = ({
    color,
    label,
    canRemove,
    onColorChange,
    onRemove,
}) => {
    const { hovered, ref } = useHover();

    return (
        <Stack gap="xs" align="center">
            <Text size="xs" fw={500} h={16}>
                {label || '\u00A0'}
            </Text>
            <Box ref={ref} pos="relative">
                <ColorSelector
                    color={color}
                    swatches={ECHARTS_DEFAULT_COLORS}
                    onColorChange={onColorChange}
                />
                {canRemove && hovered && (
                    <ActionIcon
                        size={14}
                        variant="filled"
                        color="gray"
                        radius="xl"
                        pos="absolute"
                        top={-4}
                        right={-4}
                        onClick={onRemove}
                        style={{ zIndex: 10 }}
                    >
                        <IconX size={8} />
                    </ActionIcon>
                )}
            </Box>
        </Stack>
    );
};

export const Display: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap, resultsData, colorPalette } =
        useVisualizationContext();


    const setDataLayerOpacityRef = useRef<
        ((opacity: number | undefined) => void) | null
    >(null);


    const debouncedSetDataLayerOpacity = useRef(
        debounce((value: number) => {
            setDataLayerOpacityRef.current?.(value);
        }, 100),
    ).current;


    const [localOpacity, setLocalOpacity] = useState(0.7);


    const configOpacity = isMapVisualizationConfig(visualizationConfig)
        ? (visualizationConfig.chartConfig.validConfig.dataLayerOpacity ?? 0.7)
        : 0.7;


    useEffect(() => {
        setLocalOpacity(configOpacity);
    }, [configOpacity]);


    const availableFields = useMemo(() => {
        if (!itemsMap) return [];

        return Object.values(itemsMap).filter(
            (item) =>
                isDimension(item) ||
                isCustomDimension(item) ||
                isMetric(item) ||
                isTableCalculation(item),
        );
    }, [itemsMap]);

    const mapChartConfig = isMapVisualizationConfig(visualizationConfig)
        ? visualizationConfig.chartConfig
        : null;


    const MAX_COLOR_VALUES = 50;
    const { uniqueStringValues, remainingCount } = useMemo(() => {
        if (!mapChartConfig)
            return { uniqueStringValues: [], remainingCount: 0 };
        const { valueFieldId } = mapChartConfig.validConfig;
        const valueItem = valueFieldId ? itemsMap?.[valueFieldId] : undefined;
        const isNumeric = isNumericItem(valueItem);
        const isHeatmapType =
            mapChartConfig.validConfig.locationType === MapChartType.HEATMAP;
        if (isNumeric || isHeatmapType || !valueFieldId || !resultsData?.rows)
            return { uniqueStringValues: [], remainingCount: 0 };
        const seen = new Set<string>();
        for (const row of resultsData.rows) {
            const cell = row[valueFieldId];
            if (cell?.value?.raw != null && cell.value.raw !== '') {
                seen.add(String(cell.value.raw));
            }
        }
        const sorted = Array.from(seen).sort();
        return {
            uniqueStringValues: sorted.slice(0, MAX_COLOR_VALUES),
            remainingCount: Math.max(0, sorted.length - MAX_COLOR_VALUES),
        };
    }, [mapChartConfig, itemsMap, resultsData?.rows]);

    const tileBackgroundOptions = useMemo(
        () => [
            { value: MapTileBackground.NONE, label: shuziBiTranslate("lightdash:native_dateZoom_none") },
            { value: MapTileBackground.OPENSTREETMAP, label: shuziBiTranslate("lightdash:ui_openstreetmap_fe4bcadc") },
            { value: MapTileBackground.LIGHT, label: shuziBiTranslate("lightdash:ui_light_aadb73f3") },
            { value: MapTileBackground.DARK, label: shuziBiTranslate("lightdash:ui_dark_bb4e12c5") },
            { value: MapTileBackground.VOYAGER, label: shuziBiTranslate("lightdash:ui_voyager_clean_94bc7359") },
            { value: MapTileBackground.SATELLITE, label: shuziBiTranslate("lightdash:ui_satellite_ed36a894") },
        ],
        [shuziBiLocale],
    );

    if (!mapChartConfig) {
        return null;
    }

    const {
        validConfig,
        addColor,
        removeColor,
        updateColor,
        setShowLegend,
        setSaveMapExtent,
        setMinBubbleSize,
        setMaxBubbleSize,
        setSizeFieldId,
        setValueFieldId,
        setHeatmapConfig,
        setHexbinConfig,
        setTileBackground,
        setDarkModeTileBackground,
        setBackgroundColor,
        setNoDataColor,
        setDataLayerOpacity,
        setColorOverride,
    } = mapChartConfig;

    const colors = validConfig.colorRange ?? DEFAULT_MAP_COLORS;
    const canAddColor = colors.length < 5;
    const isScatterMap =
        !validConfig.locationType ||
        validConfig.locationType === MapChartType.SCATTER;
    const isAreaMap = validConfig.locationType === MapChartType.AREA;
    const isBackgroundNone =
        validConfig.tileBackground === MapTileBackground.NONE;


    const sizeField = itemsMap
        ? validConfig.sizeFieldId
            ? itemsMap[validConfig.sizeFieldId]
            : undefined
        : undefined;


    const valueField = itemsMap
        ? validConfig.valueFieldId
            ? itemsMap[validConfig.valueFieldId]
            : undefined
        : undefined;
    const isValueFieldNumeric = isNumericItem(valueField);
    const isHeatmap = validConfig.locationType === MapChartType.HEATMAP;
    const isHexbin = validConfig.locationType === MapChartType.HEXBIN;

    const showColorRange = isValueFieldNumeric || isHeatmap || isHexbin;
    const hasSizeField = !!validConfig.sizeFieldId;
    const colorOverrides = validConfig.colorOverrides ?? {};


    setDataLayerOpacityRef.current = setDataLayerOpacity;

    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_cells_9400e4dc" /></Config.Heading>
                    {!isHeatmap && !isHexbin && (
                        <Config.Group>
                            <FieldSelect
                                label={shuziBiTranslate("lightdash:ui_color_based_on_fcd44ab1")}
                                placeholder={shuziBiTranslate("lightdash:ui_select_field_optional_547b4bbf")}
                                item={valueField}
                                items={availableFields}
                                onChange={(newField) =>
                                    setValueFieldId(
                                        newField
                                            ? getItemId(newField)
                                            : undefined,
                                    )
                                }
                                hasGrouping
                                clearable
                            />
                        </Config.Group>
                    )}
                    {isHexbin &&
                        (() => {
                            const valueBasis =
                                validConfig.hexbinConfig?.valueBasis ??
                                MapHexbinValueBasis.COUNT;
                            const isFieldBasis =
                                valueBasis === MapHexbinValueBasis.FIELD;
                            const aggregation =
                                validConfig.hexbinConfig?.aggregation ??
                                MapHexbinAggregation.SUM;
                            return (
                                <Stack gap="xs">
                                    <Config.Group>
                                        <Config.Label> <ShuziBiText i18nKey="lightdash:ui_value_based_on_6d0812de" /> </Config.Label>
                                        <SegmentedControl
                                            size="xs"
                                            value={valueBasis}
                                            data={[
                                                {
                                                    value: MapHexbinValueBasis.COUNT,
                                                    label: shuziBiTranslate("lightdash:ui_count_44186b66"),
                                                },
                                                {
                                                    value: MapHexbinValueBasis.FIELD,
                                                    label: shuziBiTranslate("lightdash:ui_field_values_12f2bbde"),
                                                },
                                            ]}
                                            onChange={(v) => {
                                                const next =
                                                    v as MapHexbinValueBasis;
                                                setHexbinConfig({
                                                    valueBasis: next,
                                                });




                                                if (
                                                    next ===
                                                    MapHexbinValueBasis.COUNT
                                                ) {
                                                    setValueFieldId(undefined);
                                                }
                                            }}
                                        />
                                    </Config.Group>
                                    <Collapse expanded={isFieldBasis}>
                                        <Stack gap="xs">
                                            <Group gap="xs" wrap="nowrap">
                                                <Config.Label> <ShuziBiText i18nKey="lightdash:ui_field_9a346a5c" /> </Config.Label>
                                                <FieldSelect
                                                    placeholder={shuziBiTranslate("lightdash:ui_select_field_10a4b0ef")}
                                                    item={valueField}
                                                    items={availableFields}
                                                    onChange={(newField) =>
                                                        setValueFieldId(
                                                            newField
                                                                ? getItemId(
                                                                      newField,
                                                                  )
                                                                : undefined,
                                                        )
                                                    }
                                                    size="xs"
                                                    hasGrouping
                                                    clearable
                                                    miw={0}
                                                    flex={1}
                                                />
                                            </Group>
                                            <Config.Group>
                                                <Config.Label> <ShuziBiText i18nKey="lightdash:ui_aggregation_1a14ec44" /> </Config.Label>
                                                <SegmentedControl
                                                    size="xs"
                                                    value={aggregation}
                                                    data={[
                                                        {
                                                            value: MapHexbinAggregation.SUM,
                                                            label: shuziBiTranslate("lightdash:ui_sum_f0f0d9ad"),
                                                        },
                                                        {
                                                            value: MapHexbinAggregation.AVG,
                                                            label: shuziBiTranslate("lightdash:ui_avg_24aa146e"),
                                                        },
                                                        {
                                                            value: MapHexbinAggregation.MIN,
                                                            label: shuziBiTranslate("lightdash:ui_min_99365b30"),
                                                        },
                                                        {
                                                            value: MapHexbinAggregation.MAX,
                                                            label: shuziBiTranslate("lightdash:ui_max_a53b6469"),
                                                        },
                                                    ]}
                                                    onChange={(v) =>
                                                        setHexbinConfig({
                                                            aggregation:
                                                                v as MapHexbinAggregation,
                                                        })
                                                    }
                                                />
                                            </Config.Group>
                                        </Stack>
                                    </Collapse>
                                </Stack>
                            );
                        })()}
                    {(isAreaMap || isScatterMap) && (
                        <Group my="xs">
                            <ColorSelector
                                color={validConfig.noDataColor ?? '#f3f3f3'}
                                swatches={ECHARTS_DEFAULT_COLORS}
                                onColorChange={setNoDataColor}
                            />
                            <Config.Label><ShuziBiText i18nKey="lightdash:ui_no_data_color_a552f423" /></Config.Label>
                        </Group>
                    )}
                    {showColorRange && (
                        <Config.Group mb="xs">
                            <Stack w="100%" gap="xs">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_color_range_9ea33838" /></Config.Label>
                                <Group gap="xs" align="flex-start">
                                    {colors.map((color, index) => {
                                        const isFirst = index === 0;
                                        const isLast =
                                            index === colors.length - 1;
                                        const label = isFirst
                                            ? 'Low'
                                            : isLast
                                              ? 'High'
                                              : '';

                                        const canRemove =
                                            !isFirst &&
                                            !isLast &&
                                            colors.length > 2;

                                        return (
                                            <ColorItem
                                                key={index}
                                                color={color}
                                                label={label}
                                                canRemove={canRemove}
                                                onColorChange={(newColor) =>
                                                    updateColor(index, newColor)
                                                }
                                                onRemove={() =>
                                                    removeColor(index)
                                                }
                                            />
                                        );
                                    })}
                                    {canAddColor && (
                                        <Stack gap={4} align="center">
                                            <Text size="xs" fw={500} h={16}>
                                                {'\u00A0'}
                                            </Text>
                                            <ActionIcon
                                                size="sm"
                                                variant="light"
                                                onClick={addColor}
                                            >
                                                <IconPlus size={14} />
                                            </ActionIcon>
                                        </Stack>
                                    )}
                                </Group>
                                <GradientBar colors={colors} />
                                {isHexbin && (
                                    <>
                                        <Config.Label mt="xs"> <ShuziBiText i18nKey="lightdash:ui_opacity_8c4054fa" /> </Config.Label>
                                        <Slider
                                            min={0.1}
                                            max={1}
                                            step={0.1}
                                            value={
                                                validConfig.hexbinConfig
                                                    ?.opacity ?? 0.7
                                            }
                                            onChange={(value) =>
                                                setHexbinConfig({
                                                    opacity: value,
                                                })
                                            }
                                            marks={[
                                                { value: 0.1, label: '0.1' },
                                                { value: 0.5, label: '0.5' },
                                                { value: 1, label: '1' },
                                            ]}
                                        />
                                    </>
                                )}
                            </Stack>
                        </Config.Group>
                    )}
                    {!showColorRange && uniqueStringValues.length > 0 && (
                        <Config.Group>
                            <Stack w="100%" gap="xs">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_value_colors_6cece760" /></Config.Label>
                                <ScrollArea.Autosize mah={300}>
                                    <Stack gap="xs">
                                        {uniqueStringValues.map((val, idx) => (
                                            <Group
                                                key={val}
                                                gap="xs"
                                                wrap="nowrap"
                                            >
                                                <ColorSelector
                                                    color={
                                                        colorOverrides[val] ??
                                                        colorPalette[
                                                            idx %
                                                                colorPalette.length
                                                        ]
                                                    }
                                                    swatches={colorPalette}
                                                    onColorChange={(c) =>
                                                        setColorOverride(val, c)
                                                    }
                                                />
                                                <Text fz="xs" truncate>
                                                    {val}
                                                </Text>
                                            </Group>
                                        ))}
                                        {remainingCount > 0 && (
                                            <Text
                                                fz="xs"
                                                c="dimmed"
                                                fs="italic"
                                            >
                                                {remainingCount} <ShuziBiText i18nKey="lightdash:ui_more_colored_automatically_a34bca15" /> </Text>
                                        )}
                                    </Stack>
                                </ScrollArea.Autosize>
                            </Stack>
                        </Config.Group>
                    )}
                    {!showColorRange &&
                        uniqueStringValues.length === 0 &&
                        !isAreaMap && (
                            <Config.Group>
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_color_a79767ed" /></Config.Label>
                                <ColorSelector
                                    color={
                                        colors[Math.floor(colors.length / 2)]
                                    }
                                    swatches={ECHARTS_DEFAULT_COLORS}
                                    onColorChange={(newColor) => {

                                        updateColor(
                                            Math.floor(colors.length / 2),
                                            newColor,
                                        );
                                    }}
                                />
                            </Config.Group>
                        )}
                    {(isScatterMap || isAreaMap) && (
                        <>
                            <Config.Label mt="xs"> <ShuziBiText i18nKey="lightdash:ui_data_layer_opacity_732636b6" /> </Config.Label>
                            <Slider
                                min={0.1}
                                max={1}
                                step={0.1}
                                value={localOpacity}
                                onChange={(value) => {
                                    setLocalOpacity(value);
                                    debouncedSetDataLayerOpacity(value);
                                }}
                                marks={[
                                    { value: 0.1, label: '0.1' },
                                    { value: 0.5, label: '0.5' },
                                    { value: 1, label: '1' },
                                ]}
                                mb="md"
                            />
                        </>
                    )}

                    {isBackgroundNone && (
                        <Config.Group>
                            <Config.Label><ShuziBiText i18nKey="lightdash:ui_background_color_da3a1ea7" /></Config.Label>
                            <ColorSelector
                                color={validConfig.backgroundColor ?? '#f3f3f3'}
                                swatches={ECHARTS_DEFAULT_COLORS}
                                onColorChange={setBackgroundColor}
                            />
                        </Config.Group>
                    )}

                    {isHexbin &&
                        (() => {
                            const sizingMode =
                                validConfig.hexbinConfig?.sizingMode ??
                                MapHexbinSizingMode.DYNAMIC;
                            const isFixed =
                                sizingMode === MapHexbinSizingMode.FIXED;
                            const showEmpty =
                                validConfig.hexbinConfig?.showEmptyBins ??
                                false;
                            return (
                                <Stack gap="xs" mt="xs">
                                    <Config.Group>
                                        <Config.Label> <ShuziBiText i18nKey="lightdash:ui_show_empty_cells_b5fe6152" /> </Config.Label>
                                        <Switch
                                            size="xs"
                                            checked={showEmpty}
                                            onChange={(e) =>
                                                setHexbinConfig({
                                                    showEmptyBins:
                                                        e.currentTarget.checked,
                                                })
                                            }
                                        />
                                    </Config.Group>
                                    <Collapse expanded={showEmpty}>
                                        <Config.Group my="xs">
                                            <Config.Label> <ShuziBiText i18nKey="lightdash:ui_empty_cell_fill_99011468" /> </Config.Label>
                                            <ColorSelector
                                                color={
                                                    validConfig.hexbinConfig
                                                        ?.emptyBinColor ??
                                                    '#adb5bd00'
                                                }
                                                swatches={[
                                                    '#adb5bd00',
                                                    ...ECHARTS_DEFAULT_COLORS,
                                                ]}
                                                withAlpha
                                                onColorChange={(c) => {
                                                    const isTransparent =
                                                        c.length === 9 &&
                                                        c.endsWith('00');
                                                    setHexbinConfig({
                                                        emptyBinColor:
                                                            isTransparent
                                                                ? null
                                                                : c,
                                                    });
                                                }}
                                            />
                                        </Config.Group>
                                    </Collapse>

                                    <Config.Group>
                                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_cell_size_bd78b871" /></Config.Label>
                                        <SegmentedControl
                                            size="xs"
                                            value={sizingMode}
                                            data={[
                                                {
                                                    value: MapHexbinSizingMode.FIXED,
                                                    label: shuziBiTranslate("lightdash:ui_fixed_5f08e136"),
                                                },
                                                {
                                                    value: MapHexbinSizingMode.DYNAMIC,
                                                    label: shuziBiTranslate("lightdash:ui_dynamic_84163328"),
                                                },
                                            ]}
                                            onChange={(v) =>
                                                setHexbinConfig({
                                                    sizingMode:
                                                        v as MapHexbinSizingMode,
                                                })
                                            }
                                        />
                                    </Config.Group>
                                    <Collapse expanded={isFixed}>
                                        <HexbinSizeSlider



                                            key={
                                                validConfig.hexbinConfig
                                                    ?.fixedResolution ??
                                                DEFAULT_FIXED_RESOLUTION
                                            }
                                            storedResolution={
                                                validConfig.hexbinConfig
                                                    ?.fixedResolution ??
                                                DEFAULT_FIXED_RESOLUTION
                                            }
                                            onCommit={(resolution) =>
                                                setHexbinConfig({
                                                    fixedResolution: resolution,
                                                })
                                            }
                                        />
                                    </Collapse>
                                </Stack>
                            );
                        })()}
                </Config.Section>
            </Config>

            {isScatterMap && (
                <Config>
                    <Config.Section>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_bubbles_f781b1d9" /></Config.Heading>
                        <FieldSelect
                            label={shuziBiTranslate("lightdash:ui_size_based_on_00707602")}
                            placeholder={shuziBiTranslate("lightdash:ui_select_field_optional_547b4bbf")}
                            item={sizeField}
                            items={availableFields}
                            onChange={(newField) =>
                                setSizeFieldId(
                                    newField ? getItemId(newField) : undefined,
                                )
                            }
                            hasGrouping
                            clearable
                        />
                        <Text size="xs" c="dimmed" mt="xs" mb="xs">
                            {hasSizeField ? 'Size range' : shuziBiTranslate("lightdash:ui_size_57f28b54")}
                        </Text>
                        {hasSizeField ? (
                            <RangeSlider
                                min={0}
                                max={100}
                                step={1}
                                minRange={1}
                                value={[
                                    validConfig.minBubbleSize ?? 5,
                                    validConfig.maxBubbleSize ?? 20,
                                ]}
                                onChange={([min, max]) => {
                                    setMinBubbleSize(min);
                                    setMaxBubbleSize(max);
                                }}
                                marks={[
                                    { value: 0, label: '0' },
                                    { value: 50, label: '50' },
                                    { value: 100, label: '100' },
                                ]}
                                mb="md"
                            />
                        ) : (
                            <Slider
                                min={0}
                                max={100}
                                step={1}
                                value={validConfig.minBubbleSize ?? 5}
                                onChange={(value) => {
                                    setMinBubbleSize(value);
                                    setMaxBubbleSize(value);
                                }}
                                marks={[
                                    { value: 0, label: '0' },
                                    { value: 50, label: '50' },
                                    { value: 100, label: '100' },
                                ]}
                                mb="md"
                            />
                        )}
                    </Config.Section>
                </Config>
            )}

            {isHeatmap && (
                <Config>
                    <Config.Section>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_heatmap_9e526016" /></Config.Heading>
                        <Text size="xs" mt="sm"> <ShuziBiText i18nKey="lightdash:ui_radius_3cd06b6c" /> </Text>
                        <Slider
                            min={1}
                            max={50}
                            step={1}
                            value={validConfig.heatmapConfig?.radius ?? 25}
                            onChange={(value) =>
                                setHeatmapConfig({ radius: value })
                            }
                            marks={[
                                { value: 1, label: '1' },
                                { value: 25, label: '25' },
                                { value: 50, label: '50' },
                            ]}
                            mb="md"
                        />
                        <Text size="xs" mt="sm"> <ShuziBiText i18nKey="lightdash:ui_blur_bdd7e04d" /> </Text>
                        <Slider
                            min={0}
                            max={30}
                            step={1}
                            value={validConfig.heatmapConfig?.blur ?? 15}
                            onChange={(value) =>
                                setHeatmapConfig({ blur: value })
                            }
                            marks={[
                                { value: 0, label: '0' },
                                { value: 15, label: '15' },
                                { value: 30, label: '30' },
                            ]}
                            mb="md"
                        />
                        <Text size="xs" mt="sm"> <ShuziBiText i18nKey="lightdash:ui_opacity_8c4054fa" /> </Text>
                        <Slider
                            min={0.1}
                            max={1}
                            step={0.1}
                            value={validConfig.heatmapConfig?.opacity ?? 0.6}
                            onChange={(value) =>
                                setHeatmapConfig({ opacity: value })
                            }
                            marks={[
                                { value: 0.1, label: '0.1' },
                                { value: 0.5, label: '0.5' },
                                { value: 1, label: '1' },
                            ]}
                            mb="md"
                        />
                    </Config.Section>
                </Config>
            )}

            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_map_extent_37f72166" /></Config.Heading>
                    <Config.Group>
                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_save_current_map_extent_042efc68" /></Config.Label>
                        <Switch
                            size="xs"
                            checked={validConfig.saveMapExtent}
                            onChange={(e) =>
                                setSaveMapExtent(e.currentTarget.checked)
                            }
                        />
                    </Config.Group>
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_legend_c1c6b690" /></Config.Heading>
                    <Config.Group>
                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_show_legend_d5b1b328" /></Config.Label>
                        <Switch
                            size="xs"
                            checked={validConfig.showLegend ?? false}
                            onChange={(e) =>
                                setShowLegend(e.currentTarget.checked)
                            }
                        />
                    </Config.Group>
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_background_map_46573c35" /></Config.Heading>
                    <Config.Group>
                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_light_mode_1247ebe3" /></Config.Label>
                        <Select
                            size="xs"
                            data={tileBackgroundOptions}
                            value={
                                validConfig.tileBackground ??
                                MapTileBackground.OPENSTREETMAP
                            }
                            onChange={(value) =>
                                setTileBackground(
                                    (value as MapTileBackground) || undefined,
                                )
                            }
                        />
                    </Config.Group>
                    <Config.Group>
                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_dark_mode_17bd6fa8" /></Config.Label>
                        <Select
                            size="xs"
                            data={tileBackgroundOptions}
                            value={
                                validConfig.darkModeTileBackground ??
                                MapTileBackground.DARK
                            }
                            onChange={(value) =>
                                setDarkModeTileBackground(
                                    (value as MapTileBackground) || undefined,
                                )
                            }
                        />
                    </Config.Group>
                </Config.Section>
            </Config>
        </Stack>
    );
});
