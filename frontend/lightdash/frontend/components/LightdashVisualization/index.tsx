// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { assertUnreachable, ChartType } from '@lightdash/common';
import { Anchor, Skeleton, Text } from '@mantine/core';
import { IconChartBarOff } from '@tabler/icons-react';
import {
    forwardRef,
    Fragment,
    lazy,
    memo,
    Suspense,
    useEffect,
    useRef,
    useState,
} from 'react';
import { EmptyState } from '../common/EmptyState';
import MantineIcon from '../common/MantineIcon';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';
import CustomVisualization from '../CustomVisualization';
import DataAppVizRenderer from '../DataAppVizRenderer';
import FunnelChart from '../FunnelChart';
import SimpleChart from '../SimpleChart';
import SimpleGauge from '../SimpleGauge';
import SimplePieChart from '../SimplePieChart';
import SimpleSankey from '../SimpleSankey';
import SimpleStatistic from '../SimpleStatistic';
import SimpleTable from '../SimpleTable';
import SimpleTreemap from '../SimpleTreemap';
import classes from './LightdashVisualization.module.css';
import { useVisualizationContext } from './useVisualizationContext';


const LazySimpleMap = lazy(() => import('../SimpleMap'));











function useDeferredVisibility(enabled: boolean) {
    const sentinelRef = useRef<HTMLDivElement>(null);
    const [isVisible, setIsVisible] = useState(!enabled);

    useEffect(() => {
        if (!enabled || isVisible) return;

        const el = sentinelRef.current;
        if (!el) return;



        const rect = el.getBoundingClientRect();
        if (rect.top < window.innerHeight + 200) {
            setIsVisible(true);
            return;
        }

        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setIsVisible(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '200px' },
        );

        observer.observe(el);
        return () => observer.disconnect();
    }, [enabled, isVisible]);

    return { sentinelRef, isVisible };
}

interface LightdashVisualizationProps {
    isDashboard?: boolean;
    tileUuid?: string;
    isTitleHidden?: boolean;

    description?: string;
    className?: string;
    'data-testid'?: string;
    onScreenshotReady?: () => void;
    onScreenshotError?: () => void;
    enableContextMenu?: boolean;
}

const LightdashVisualization = memo(
    forwardRef<HTMLDivElement, LightdashVisualizationProps>(
        (
            {
                isDashboard = false,
                tileUuid,
                isTitleHidden = false,
                description,
                className,
                onScreenshotReady,
                onScreenshotError,
                enableContextMenu = true,
                ...props
            },
            ref,
        ) => {
const shuziBiLocale = shuziBiUseLocale();

            const { visualizationConfig, minimal, apiErrorDetail } =
                useVisualizationContext();

            const { sentinelRef, isVisible } = useDeferredVisibility(
                isDashboard && !minimal,
            );

            if (!visualizationConfig) {
                return null;
            }

            if (apiErrorDetail) {
                return (
                    <div
                        ref={ref}
                        className={className}
                        data-testid={props['data-testid']}
                    >
                        <EmptyState
                            icon={

                                <MantineIcon
                                    color="ldGray.5"
                                    size="xxl"
                                    icon={IconChartBarOff}
                                />
                            }
                            h="100%"
                            w="100%"
                            justify="center"
                            title={shuziBiTranslate("lightdash:ui_unable_to_load_visualization_addc45c6")}
                            description={
                                <Fragment>
                                    <Text className={classes.errorMessage}>
                                        {apiErrorDetail.message || ''}
                                    </Text>
                                    {apiErrorDetail.data.documentationUrl && (
                                        <Fragment>
                                            <Anchor
                                                href={
                                                    apiErrorDetail.data
                                                        .documentationUrl
                                                }
                                                target="_blank"
                                                rel="noreferrer"
                                                fz="xs"
                                                fw="bold"
                                            > <ShuziBiText i18nKey="lightdash:ui_learn_how_to_resolve_this_in_our_documentation_8f6d1b78" /> </Anchor>
                                        </Fragment>
                                    )}
                                </Fragment>
                            }
                        ></EmptyState>
                    </div>
                );
            }


            let chartContent: React.ReactNode;

            switch (visualizationConfig.chartType) {
                case ChartType.BIG_NUMBER:
                    chartContent = (
                        <SimpleStatistic
                            minimal={minimal}
                            isTitleHidden={isTitleHidden}
                            description={description}
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.TABLE:
                    chartContent = (
                        <SimpleTable
                            tileUuid={tileUuid}
                            minimal={minimal}
                            isDashboard={!!isDashboard}
                            $shouldExpand
                            enableContextMenu={enableContextMenu}
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.CARTESIAN:
                    chartContent = (
                        <SimpleChart
                            isInDashboard={!!isDashboard}
                            $shouldExpand
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.PIE:
                    chartContent = (
                        <SimplePieChart
                            isInDashboard={!!isDashboard}
                            $shouldExpand
                            enableContextMenu={enableContextMenu}
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.FUNNEL:
                    chartContent = (
                        <FunnelChart
                            isInDashboard={!!isDashboard}
                            $shouldExpand
                            enableContextMenu={enableContextMenu}
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.TREEMAP:
                    chartContent = (
                        <SimpleTreemap
                            isInDashboard={!!isDashboard}
                            $shouldExpand
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.GAUGE:
                    chartContent = (
                        <SimpleGauge
                            isInDashboard={isDashboard}
                            $shouldExpand
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.MAP:
                    chartContent = (
                        <Suspense
                            fallback={
                                <SuboptimalState
                                    title={shuziBiTranslate("lightdash:ui_loading_map_f24bbdf3")}
                                    loading
                                />
                            }
                        >
                            <LazySimpleMap
                                isInDashboard={isDashboard}
                                $shouldExpand
                                onScreenshotReady={onScreenshotReady}
                                onScreenshotError={onScreenshotError}
                            />
                        </Suspense>
                    );
                    break;
                case ChartType.CUSTOM:
                    chartContent = (
                        <CustomVisualization
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.SANKEY:
                    chartContent = (
                        <SimpleSankey
                            isInDashboard={!!isDashboard}
                            $shouldExpand
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                case ChartType.DATA_APP_VIZ:
                    chartContent = (
                        <DataAppVizRenderer
                            onScreenshotReady={onScreenshotReady}
                            onScreenshotError={onScreenshotError}
                        />
                    );
                    break;
                default:
                    return assertUnreachable(
                        visualizationConfig,
                        `Chart type is not implemented`,
                    );
            }



            return (
                <div
                    ref={ref}
                    className={className}
                    data-testid={props['data-testid']}
                    style={{
                        width: '100%',
                        height: '100%',
                        minHeight: 'inherit',
                        display: 'flex',
                        flexDirection: 'column',
                    }}
                >
                    {isVisible ? (
                        chartContent
                    ) : (
                        <div ref={sentinelRef} style={{ flex: 1 }}>
                            <Skeleton h="100%" w="100%" />
                        </div>
                    )}
                </div>
            );
        },
    ),
);

export default LightdashVisualization;
