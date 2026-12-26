// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    CartesianSeriesType,
    ChartKind,
    ChartType,
    getAppDisplayName,
    isSeriesWithMixedChartTypes,
    type DataAppViz,
} from '@lightdash/common';
import {
    IconChartArea,
    IconChartAreaLine,
    IconChartBar,
    IconChartDots,
    IconChartLine,
    IconChartPie,
    IconChartTreemap,
    IconCode,
    IconFilter,
    IconGauge,
    IconGitMerge,
    IconMap,
    IconSquareNumber1,
    IconTable,
    type Icon as TablerIcon,
} from '@tabler/icons-react';
import { getChartTypeIcon } from '../../../features/chartTypes/utils/chartTypeIcons';
import {
    isBigNumberVisualizationConfig,
    isCartesianVisualizationConfig,
    isCustomVisualizationConfig,
    isDataAppVizVisualizationConfig,
    isFunnelVisualizationConfig,
    isGaugeVisualizationConfig,
    isMapVisualizationConfig,
    isPieVisualizationConfig,
    isSankeyVisualizationConfig,
    isTableVisualizationConfig,
    isTreemapVisualizationConfig,
} from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';

export type ChartTypeOption = {
    id: ChartKind;
    label: string;
    icon: TablerIcon;
    rotatedIcon: boolean;
    selected: boolean;
    select: () => void;
};

export type SelectedChartType = Pick<
    ChartTypeOption,
    'id' | 'label' | 'icon' | 'rotatedIcon'
>;

const MIXED_CHART_TYPE: SelectedChartType = {
    id: ChartKind.MIXED,
    get label() { return shuziBiTranslate("lightdash:ui_mixed_28d8d027"); },
    icon: IconChartAreaLine,
    rotatedIcon: false,
};

const CUSTOM_CHART_TYPE: SelectedChartType = {
    id: ChartKind.CUSTOM,
    get label() { return shuziBiTranslate("lightdash:ui_custom_f22813ad"); },
    icon: IconCode,
    rotatedIcon: false,
};


export const projectChartTypeItem = (
    dataAppViz: DataAppViz | null,
): SelectedChartType => ({
    id: ChartKind.DATA_APP_VIZ,
    label: dataAppViz
        ? getAppDisplayName(dataAppViz.name, dataAppViz.dataAppVizUuid)
        : 'Custom chart type',
    icon: getChartTypeIcon(dataAppViz?.icon ?? null),
    rotatedIcon: false,
});

export const useChartTypeOptions = () => {
const shuziBiLocale = shuziBiUseLocale();

const {
        visualizationConfig,
        setChartType,
        setCartesianType,
        setStacking,
        isLoading,
        resultsData,
        pivotDimensions,
    } = useVisualizationContext();

    const disabled = isLoading || !resultsData || resultsData.rows.length <= 0;
    const cartesianConfig = isCartesianVisualizationConfig(visualizationConfig)
        ? visualizationConfig.chartConfig
        : undefined;
    const cartesianType = cartesianConfig?.dirtyChartType;
    const cartesianFlipAxis = cartesianConfig?.dirtyLayout?.flipAxes;
    const hasSingleCartesianType = cartesianConfig
        ? !isSeriesWithMixedChartTypes(
              cartesianConfig.dirtyEchartsConfig?.series,
          )
        : undefined;

    const resetCartesianState = () => {
        setStacking(undefined);
        setCartesianType(undefined);
    };
    const resetCartesian = (chartType: ChartType) => {
        resetCartesianState();
        setChartType(chartType);
    };

    const options: ChartTypeOption[] = [
        {
            id: ChartKind.TABLE,
            label: shuziBiTranslate("lightdash:ui_table_37e8a042"),
            icon: IconTable,
            rotatedIcon: false,
            selected: isTableVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.TABLE),
        },
        {
            id: ChartKind.VERTICAL_BAR,
            label: shuziBiTranslate("lightdash:ui_bar_chart_55038609"),
            icon: IconChartBar,
            rotatedIcon: false,
            selected:
                hasSingleCartesianType === true &&
                cartesianType === CartesianSeriesType.BAR &&
                !cartesianFlipAxis,
            select: () => {
                setCartesianType({
                    type: CartesianSeriesType.BAR,
                    flipAxes: false,
                    hasAreaStyle: false,
                });
                setChartType(ChartType.CARTESIAN);
            },
        },
        {
            id: ChartKind.HORIZONTAL_BAR,
            label: shuziBiTranslate("lightdash:ui_horizontal_bar_chart_c6fdb97f"),
            icon: IconChartBar,
            rotatedIcon: true,
            selected:
                hasSingleCartesianType === true &&
                cartesianType === CartesianSeriesType.BAR &&
                cartesianFlipAxis === true,
            select: () => {
                setCartesianType({
                    type: CartesianSeriesType.BAR,
                    flipAxes: true,
                    hasAreaStyle: false,
                });
                if (!pivotDimensions) setStacking(false);
                setChartType(ChartType.CARTESIAN);
            },
        },
        {
            id: ChartKind.LINE,
            label: shuziBiTranslate("lightdash:ui_line_chart_affbb16d"),
            icon: IconChartLine,
            rotatedIcon: false,
            selected:
                hasSingleCartesianType === true &&
                cartesianType === CartesianSeriesType.LINE,
            select: () => {
                setCartesianType({
                    type: CartesianSeriesType.LINE,
                    flipAxes: false,
                    hasAreaStyle: false,
                });
                setStacking(false);
                setChartType(ChartType.CARTESIAN);
            },
        },
        {
            id: ChartKind.AREA,
            label: shuziBiTranslate("lightdash:ui_area_chart_ddb5de34"),
            icon: IconChartArea,
            rotatedIcon: false,
            selected:
                hasSingleCartesianType === true &&
                cartesianType === CartesianSeriesType.AREA,
            select: () => {
                setCartesianType({
                    type: CartesianSeriesType.LINE,
                    flipAxes: false,
                    hasAreaStyle: true,
                });
                setStacking(true);
                setChartType(ChartType.CARTESIAN);
            },
        },
        {
            id: ChartKind.SCATTER,
            label: shuziBiTranslate("lightdash:ui_scatter_chart_e06beada"),
            icon: IconChartDots,
            rotatedIcon: false,
            selected:
                hasSingleCartesianType === true &&
                cartesianType === CartesianSeriesType.SCATTER,
            select: () => {
                setCartesianType({
                    type: CartesianSeriesType.SCATTER,
                    flipAxes: false,
                    hasAreaStyle: false,
                });
                setStacking(false);
                setChartType(ChartType.CARTESIAN);
            },
        },
        {
            id: ChartKind.PIE,
            label: shuziBiTranslate("lightdash:ui_pie_chart_a6a9550b"),
            icon: IconChartPie,
            rotatedIcon: false,
            selected: isPieVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.PIE),
        },
        {
            id: ChartKind.FUNNEL,
            label: shuziBiTranslate("lightdash:ui_funnel_chart_80b41474"),
            icon: IconFilter,
            rotatedIcon: false,
            selected: isFunnelVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.FUNNEL),
        },
        {
            id: ChartKind.TREEMAP,
            label: shuziBiTranslate("lightdash:ui_treemap_3dda32b5"),
            icon: IconChartTreemap,
            rotatedIcon: false,
            selected: isTreemapVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.TREEMAP),
        },
        {
            id: ChartKind.GAUGE,
            label: shuziBiTranslate("lightdash:ui_gauge_ea35212e"),
            icon: IconGauge,
            rotatedIcon: false,
            selected: isGaugeVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.GAUGE),
        },
        {
            id: ChartKind.SANKEY,
            label: shuziBiTranslate("lightdash:ui_sankey_31a2778c"),
            icon: IconGitMerge,
            rotatedIcon: false,
            selected: isSankeyVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.SANKEY),
        },
        {
            id: ChartKind.MAP,
            label: shuziBiTranslate("lightdash:ui_map_abe0ec5b"),
            icon: IconMap,
            rotatedIcon: false,
            selected: isMapVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.MAP),
        },
        {
            id: ChartKind.BIG_NUMBER,
            label: shuziBiTranslate("lightdash:ui_big_value_4b215ccb"),
            icon: IconSquareNumber1,
            rotatedIcon: false,
            selected: isBigNumberVisualizationConfig(visualizationConfig),
            select: () => resetCartesian(ChartType.BIG_NUMBER),
        },
    ];

    const vegaOption: ChartTypeOption = {
        id: ChartKind.CUSTOM,
        label: shuziBiTranslate("lightdash:ui_vega_json_editor_fc5dee2d"),
        icon: IconCode,
        rotatedIcon: false,
        selected: isCustomVisualizationConfig(visualizationConfig),
        select: () => resetCartesian(ChartType.CUSTOM),
    };

    const isCustomChart =
        isCustomVisualizationConfig(visualizationConfig) ||
        isDataAppVizVisualizationConfig(visualizationConfig);


    const selectedChartType: SelectedChartType = isCustomChart
        ? CUSTOM_CHART_TYPE
        : (options.find((option) => option.selected) ?? MIXED_CHART_TYPE);



    const getSelectedChartTypeItem = (
        chartType: ChartType,
        dataAppViz: DataAppViz | null,
    ): SelectedChartType => {
        if (chartType === ChartType.DATA_APP_VIZ) {
            return projectChartTypeItem(dataAppViz);
        }
        if (chartType === ChartType.CUSTOM) return vegaOption;
        return selectedChartType;
    };

    return {
        disabled,
        getSelectedChartTypeItem,
        isCustomChart,
        // SHUZI-PATCH
        options: options.filter((option) => option.id !== ChartKind.MAP), // SHUZI-PATCH
        resetCartesianState,
        selectedChartType,
        vegaOption,
    };
};
