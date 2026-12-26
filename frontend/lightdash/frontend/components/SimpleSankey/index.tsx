// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Box } from '@mantine/core';
import { IconFilterOff } from '@tabler/icons-react';
import { type EChartsReactProps, type Opts } from 'echarts-for-react/lib/types';
import { memo, useEffect, useRef, type FC } from 'react';
import useEchartsSankeyConfig from '../../hooks/echarts/useEchartsSankeyConfig';
import LoadingChart from '../common/LoadingChart';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';
import EChartsReact from '../EChartsReactWrapper';
import { useVisualizationContext } from '../LightdashVisualization/useVisualizationContext';

const EmptyChart = () => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Box h="100%" w="100%" py="xl">
        <SuboptimalState
            title={shuziBiTranslate("lightdash:ui_no_data_available_163afb9d")}
            description={shuziBiTranslate("lightdash:ui_select_a_source_dimension_a_target_dimension_and_a_weight_metric_to_create_a_sankey_diagram_multi_level_flows_are_supported_when_nodes_appear_as_both_source_and_target_88fa1ab1")}
            icon={IconFilterOff}
        />
    </Box>
); };

type SimpleSankeyProps = Omit<EChartsReactProps, 'option'> & {
    isInDashboard: boolean;
    $shouldExpand?: boolean;
    className?: string;
    onScreenshotReady?: () => void;
    onScreenshotError?: () => void;
};

const EchartOptions: Opts = { renderer: 'svg' };

const SimpleSankey: FC<SimpleSankeyProps> = memo(
    ({ onScreenshotReady, onScreenshotError, ...props }) => {
        const { chartRef, isLoading, resultsData } = useVisualizationContext();

        const sankeyChartOptions = useEchartsSankeyConfig(props.isInDashboard);

        const hasSignaledScreenshotReady = useRef(false);

        useEffect(() => {
            if (hasSignaledScreenshotReady.current) return;
            if (!onScreenshotReady && !onScreenshotError) return;
            if (!isLoading) {
                onScreenshotReady?.();
                hasSignaledScreenshotReady.current = true;
            }
        }, [
            isLoading,
            sankeyChartOptions,
            onScreenshotReady,
            onScreenshotError,
        ]);

        useEffect(() => {

            resultsData?.setFetchAll(true);
        }, [resultsData]);

        useEffect(() => {
            const listener = () =>
                chartRef.current?.getEchartsInstance().resize();
            window.addEventListener('resize', listener);
            return () => window.removeEventListener('resize', listener);
        });

        if (isLoading) return <LoadingChart />;
        if (!sankeyChartOptions) return <EmptyChart />;

        return (
            <EChartsReact
                ref={chartRef}
                className={props.className}
                style={
                    props.$shouldExpand
                        ? {
                              minHeight: 'inherit',
                              height: '100%',
                              width: '100%',
                              overflow: 'hidden',
                          }
                        : {
                              minHeight: 'inherit',
                              width: '100%',
                              overflow: 'hidden',
                          }
                }
                opts={EchartOptions}
                option={sankeyChartOptions}
                notMerge
                {...props}
            />
        );
    },
);

export default SimpleSankey;
