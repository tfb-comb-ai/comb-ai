// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    FeatureFlags,
    type CacheMetadata,
    type QueryResultsPerformance,
    type QueryResultsPreAggregate,
} from '@lightdash/common';
import { ActionIcon, Divider, Menu, Stack, Popover } from '@mantine/core';
import {
    IconClock,
    IconClockBolt,
    IconClockPlay,
    IconDatabase,
    IconHourglass,
    IconLayoutRows,
    IconNetwork,
    IconServer,
} from '@tabler/icons-react';
import { type FC } from 'react';
import { useUiStrings } from '../../ee/providers/Embed/useUiStrings';
import { useServerFeatureFlag } from '../../hooks/useServerOrClientFeatureFlag';
import MantineIcon from '../common/MantineIcon';
import InfoRow from '../common/PageHeader/InfoRow';

type TileExecutionInfoProps = {
    cacheMetadata: CacheMetadata;
    preAggregate: QueryResultsPreAggregate | null;
    performance: QueryResultsPerformance | undefined;
    totalClientFetchTimeMs: number | undefined;
    totalResults: number | undefined;
    targetVariant?: 'actionIcon' | 'menuItem';
};



function getResultSource(
    cacheMetadata: CacheMetadata,
    preAggregate: QueryResultsPreAggregate | null,
): string {
    if (cacheMetadata.cacheHit) return 'Result cache';
    if (preAggregate) {
        if (preAggregate.fallbackReason !== null)
            return 'Warehouse (pre-aggregate failed)';
        return preAggregate.execution === 'duckdb'
            ? 'DuckDB pre-aggregate'
            : 'External pre-aggregate';
    }
    if (cacheMetadata.preAggregate?.hit) return 'DuckDB pre-aggregate';
    return 'Warehouse';
}

function isServedFromPreAggregate(
    cacheMetadata: CacheMetadata,
    preAggregate: QueryResultsPreAggregate | null,
): boolean {
    if (preAggregate) return preAggregate.fallbackReason === null;
    return cacheMetadata.preAggregate?.hit ?? false;
}

const TileExecutionInfo: FC<TileExecutionInfoProps> = ({
    cacheMetadata,
    preAggregate,
    performance,
    totalClientFetchTimeMs,
    totalResults,
    targetVariant = 'actionIcon',
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const getUiString = useUiStrings();
    const { data: showExecutionTimeFlag } = useServerFeatureFlag(
        FeatureFlags.ShowExecutionTime,
    );
    const isEnabled = showExecutionTimeFlag?.enabled ?? false;

    if (
        !isEnabled ||
        performance === undefined ||
        totalClientFetchTimeMs === undefined
    ) {
        return null;
    }

    const networkOverheadMs =
        totalClientFetchTimeMs -
        (performance.initialQueryExecutionMs ?? 0) -
        (performance.queueTimeMs ?? 0);
    const icon = isServedFromPreAggregate(cacheMetadata, preAggregate)
        ? IconClockBolt
        : IconClock;

    return (
        <Popover withArrow position="bottom-end" offset={4} arrowOffset={10}>
            <Popover.Dropdown
                maw="calc(100vw - 24px)"
                mah="calc(100dvh - 24px)"
                style={{ overflowY: 'auto' }}
            >
                <Stack gap={10} w={240} p={4}>
                    <InfoRow icon={IconLayoutRows} label={shuziBiTranslate("lightdash:ui_rows_aab95b9f")}>
                        {(totalResults ?? 0).toLocaleString()}
                    </InfoRow>

                    <InfoRow icon={IconDatabase} label={shuziBiTranslate("lightdash:ui_source_58267a45")}>
                        {getResultSource(cacheMetadata, preAggregate)}
                    </InfoRow>

                    <Divider />

                    {performance.queueTimeMs !== null && (
                        <InfoRow icon={IconHourglass} label={shuziBiTranslate("lightdash:ui_queue_be3c5067")}>
                            {performance.queueTimeMs}<ShuziBiText i18nKey="lightdash:ui_ms_58862793" /> </InfoRow>
                    )}

                    {performance.initialQueryExecutionMs !== null && (
                        <InfoRow icon={IconServer} label={shuziBiTranslate("lightdash:ui_execution_80515599")}>
                            {performance.initialQueryExecutionMs}<ShuziBiText i18nKey="lightdash:ui_ms_58862793" /> </InfoRow>
                    )}

                    {networkOverheadMs > 0 && (
                        <InfoRow icon={IconNetwork} label={shuziBiTranslate("lightdash:ui_network_af39be20")}>
                            {Math.round(networkOverheadMs)}<ShuziBiText i18nKey="lightdash:ui_ms_58862793" /> </InfoRow>
                    )}

                    <Divider />

                    <InfoRow icon={IconClockPlay} label={shuziBiTranslate("lightdash:ui_total_03eece5a")}>
                        {totalClientFetchTimeMs}<ShuziBiText i18nKey="lightdash:ui_ms_58862793" /> </InfoRow>
                </Stack>
            </Popover.Dropdown>
            <Popover.Target>
                {targetVariant === 'menuItem' ? (
                    <Menu.Item
                        closeMenuOnClick={false}
                        leftSection={<MantineIcon icon={icon} />}
                    >
                        {getUiString('tileMenu.execution')}
                    </Menu.Item>
                ) : (
                    <ActionIcon
                        aria-label={getUiString('tileMenu.execution')}
                        size="sm"
                    >
                        <MantineIcon icon={icon} />
                    </ActionIcon>
                )}
            </Popover.Target>
        </Popover>
    );
};

export default TileExecutionInfo;
