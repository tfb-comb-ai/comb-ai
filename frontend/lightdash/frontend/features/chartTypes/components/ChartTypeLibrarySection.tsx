// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { FeatureFlags } from '@lightdash/common';
import { Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import Callout from '../../../components/common/Callout';
import EmptyStateLoader from '../../../components/common/EmptyStateLoader';
import InlineErrorState from '../../../components/common/InlineErrorState';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import useTracking from '../../../providers/Tracking/useTracking';
import { EventName } from '../../../types/Events';
import { useRegistryChartTypes } from '../hooks/useRegistryChartTypes';
import ChartTypeLibraryCard from './ChartTypeLibraryCard';
import ChartTypeLibraryDetailModal from './ChartTypeLibraryDetailModal';

type Props = {
    projectUuid: string;
    withHeader?: boolean;

    onInstalled?: (appUuid: string) => void;
};







const ChartTypeLibrarySection: FC<Props> = ({
    projectUuid,
    withHeader = true,
    onInstalled,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const flagQuery = useServerFeatureFlag(FeatureFlags.ChartTypeRegistry);
    const flagEnabled = flagQuery.data?.enabled ?? false;
    const registryQuery = useRegistryChartTypes(projectUuid, flagEnabled);
    const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
    const { track } = useTracking();

    const charts = useMemo(
        () => registryQuery.data?.charts ?? [],
        [registryQuery.data?.charts],
    );



    const visibleCharts = useMemo(
        () =>
            charts.filter(
                (chart) =>
                    chart.state === 'not_installed' ||
                    chart.state === 'incompatible',
            ),
        [charts],
    );
    const registryEnabled = registryQuery.data?.registryEnabled === true;

    const hasTrackedView = useRef(false);
    useEffect(() => {
        if (hasTrackedView.current || !flagEnabled || !registryEnabled) return;
        hasTrackedView.current = true;
        track({
            name: EventName.CHART_TYPE_LIBRARY_VIEWED,
            properties: { projectUuid, chartCount: visibleCharts.length },
        });
    }, [
        flagEnabled,
        registryEnabled,
        visibleCharts.length,
        projectUuid,
        track,
    ]);

    if (!flagEnabled) {
        return null;
    }

    if (registryQuery.data && !registryQuery.data.registryEnabled) {
        return null;
    }

    const allInstalled = charts.length > 0 && visibleCharts.length === 0;
    const selected =
        visibleCharts.find((chart) => chart.slug === selectedSlug) ?? null;


    const isOffline = !!registryQuery.error && !registryQuery.data;

    return (
        <Stack gap="md">
            {withHeader && (
                <Group justify="space-between" align="center">
                    <Group gap={6} align="baseline">
                        <Text size="md" fw={600} c="ldGray.8"> <ShuziBiText i18nKey="lightdash:ui_chart_type_library_5cafc845" /> </Text>
                        {registryQuery.data && (
                            <Text fz="xs" c="dimmed">
                                ({visibleCharts.length})
                            </Text>
                        )}
                    </Group>
                </Group>
            )}

            <Callout variant="info"> <ShuziBiText i18nKey="lightdash:ui_these_chart_types_are_available_to_add_to_your_instance_once_installed_they_can_be_used_by_anyone_building_charts_in_your_organization_73face2d" /> </Callout>

            {registryQuery.isInitialLoading ? (
                <EmptyStateLoader title={shuziBiTranslate("lightdash:ui_loading_chart_type_library_b21aa842")} />
            ) : isOffline ? (
                <InlineErrorState
                    message="The chart type library can't be reached right now. It may be a temporary outage or a network restriction on this instance."
                    onRetry={() => void registryQuery.refetch()}
                />
            ) : visibleCharts.length === 0 ? (
                <Paper variant="dotted" p="xl">
                    <Text ta="center" fz="xs" c="dimmed">
                        {allInstalled
                            ? 'Every chart type from the library is installed — find them in your installed chart types.'
                            : 'No chart types available in the registry yet.'}
                    </Text>
                </Paper>
            ) : (
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
                    {visibleCharts.map((chart) => (
                        <ChartTypeLibraryCard
                            key={chart.slug}
                            item={chart}
                            onClick={() => {
                                track({
                                    name: EventName.CHART_TYPE_LIBRARY_CHART_CLICKED,
                                    properties: {
                                        projectUuid,
                                        chartSlug: chart.slug,
                                        channel: chart.channel ?? 'stable',
                                        state: chart.state,
                                    },
                                });
                                setSelectedSlug(chart.slug);
                            }}
                        />
                    ))}
                </SimpleGrid>
            )}

            {selected && (
                <ChartTypeLibraryDetailModal
                    projectUuid={projectUuid}
                    item={selected}
                    onClose={() => setSelectedSlug(null)}
                    onInstalled={onInstalled}
                />
            )}
        </Stack>
    );
};

export default ChartTypeLibrarySection;
