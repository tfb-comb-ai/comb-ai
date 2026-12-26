// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Anchor, Text, useMantineColorScheme } from '@mantine/core';
import { IconGraphOff } from '@tabler/icons-react';
import {
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    type FC,
} from 'react';
import { dark as vegaDarkTheme } from 'vega-themes';
import { type CustomVisualizationConfigAndData } from '../../hooks/useCustomVisualizationConfig';
import LoadingChart from '../common/LoadingChart';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';
import { isCustomVisualizationConfig } from '../LightdashVisualization/types';
import { useVisualizationContext } from '../LightdashVisualization/useVisualizationContext';
import { vegaStyleConfig } from './vegaConfig';
import { formatTooltipWithoutImages } from '@/lightdash/adapter/shims/vegaTooltip'; // SHUZI-PATCH
import { resolveCssVars } from '@/lightdash/adapter/shims/vegaColors'; // SHUZI-PATCH

// SHUZI-PATCH
const refuse = () => Promise.reject(new Error('自定义图只能使用本次查询结果，不加载外部数据')); // SHUZI-PATCH
const NO_EXTERNAL_LOADER = { load: refuse, sanitize: refuse, http: refuse, file: refuse }; // SHUZI-PATCH

const VegaEmbed = lazy(async () => {
    const module = await import('react-vega');
    return { default: module.VegaEmbed };
});

type Props = {
    className?: string;
    onScreenshotReady?: () => void;
    onScreenshotError?: () => void;
};

const CustomVisualization: FC<Props> = ({
    onScreenshotReady,
    onScreenshotError,
    ...props
}) => {
const shuziBiLocale = shuziBiUseLocale();

const { colorScheme } = useMantineColorScheme();
    const isDarkMode = colorScheme === 'dark';

    const {
        isLoading,
        visualizationConfig,
        resultsData,
        containerWidth,
        containerHeight,
    } = useVisualizationContext();

    const hasSignaledScreenshotReady = useRef(false);



    const vegaConfig: Record<string, unknown> = useMemo(
        () => ({
            ...(isDarkMode ? vegaDarkTheme : {}),
            ...vegaStyleConfig,
        }),
        [isDarkMode],
    );

    const handleVegaEmbed = useCallback(() => {
        if (hasSignaledScreenshotReady.current) return;
        onScreenshotReady?.();
        hasSignaledScreenshotReady.current = true;
    }, [onScreenshotReady]);

    const handleVegaError = useCallback(() => {
        if (hasSignaledScreenshotReady.current) return;
        onScreenshotError?.();
        hasSignaledScreenshotReady.current = true;
    }, [onScreenshotError]);

    useEffect(() => {

        resultsData?.setFetchAll(true);
    }, [resultsData]);





    useEffect(() => {
        if (hasSignaledScreenshotReady.current) return;
        if (!onScreenshotReady && !onScreenshotError) return;
        if (isLoading || !isCustomVisualizationConfig(visualizationConfig))
            return;

        const { validConfig, series } =
            visualizationConfig.chartConfig as CustomVisualizationConfigAndData;
        if (!validConfig.spec || !series || series.length === 0) {
            onScreenshotReady?.();
            hasSignaledScreenshotReady.current = true;
        }
    }, [isLoading, visualizationConfig, onScreenshotReady, onScreenshotError]);

    if (!isCustomVisualizationConfig(visualizationConfig)) return null;
    const spec = visualizationConfig.chartConfig.validConfig.spec;

    if (isLoading) {
        return <LoadingChart />;
    }

    if (
        !visualizationConfig ||
        !isCustomVisualizationConfig(visualizationConfig) ||
        !spec
    ) {
        return (
            <div style={{ height: '100%', width: '100%', padding: '50px 0' }}>
                <SuboptimalState
                    title={shuziBiTranslate("lightdash:ui_no_visualization_loaded_4f3fbdff")}
                    description={
                        <Text> <ShuziBiText i18nKey="lightdash:ui_start_by_entering_your_6d30baa4" />{' '}
                            <Anchor
                                href="https://vega.github.io/vega-lite/examples/"
                                target="_blank"
                            > <ShuziBiText i18nKey="lightdash:ui_vega_lite_json_6096cd05" /> </Anchor>{' '} <ShuziBiText i18nKey="lightdash:ui_code_or_choose_from_our_pre_built_templates_to_create_your_chart_1224dae6" /> </Text>
                    }
                    icon={IconGraphOff}
                />
            </div>
        );
    }



    const visProps =
        visualizationConfig.chartConfig as CustomVisualizationConfigAndData;


    if (!visProps.series || visProps.series.length === 0) {
        return (
            <div style={{ height: '100%', width: '100%', padding: '50px 0' }}>
                <SuboptimalState
                    title={shuziBiTranslate("lightdash:ui_no_data_available_163afb9d")}
                    description={shuziBiTranslate("lightdash:ui_query_metrics_and_dimensions_with_results_343c696b")}
                    icon={IconGraphOff}
                />
            </div>
        );
    }

    const data = { values: visProps.series };





    if (!containerWidth || !containerHeight) {
        return <LoadingChart />;
    }

    return (
        <div
            className={[props.className, 'shuzi-vega-no-cursor'].filter(Boolean).join(' ')} // SHUZI-PATCH
            style={{
                minHeight: 'inherit',
                height: '100%',
                width: '100%',
                overflow: 'hidden',
            }}
        >
            <Suspense fallback={<LoadingChart />}>
                <VegaEmbed
                    style={{
                        width: containerWidth,
                        height: containerHeight,
                    }}





                    // @ts-ignore
                    spec={{
                        ...spec,
                        usermeta: undefined, // SHUZI-PATCH
                        // @ts-ignore
                        width: containerWidth,
                        // @ts-ignore
                        height: containerHeight,
                        // @ts-ignore
                        data: data,

                        // SHUZI-PATCH
                        config: resolveCssVars({
                            ...vegaConfig,
                            ...(spec.config || {}),
                            events: { ...(spec.config?.events || {}), globalCursor: false, bind: 'none' }, // SHUZI-PATCH
                        }),
                    }}
                    options={{
                        // SHUZI-PATCH
                        renderer: 'canvas', // SHUZI-PATCH
                        loader: NO_EXTERNAL_LOADER, // SHUZI-PATCH
                        tooltip: { formatTooltip: formatTooltipWithoutImages }, // SHUZI-PATCH
                        actions: false,




                        ast: true,
                    }}
                    onEmbed={handleVegaEmbed}
                    onError={handleVegaError}
                />
            </Suspense>
        </div>
    );
};

export default CustomVisualization;
