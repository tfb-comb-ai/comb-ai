// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { PreAggregateMissReason } from '@lightdash/common';
import { ThemeIcon, Tooltip } from '@mantine/core';
import { IconBolt, IconBoltOff } from '@tabler/icons-react';
import { memo, useMemo, type FC } from 'react';
import {
    selectPreAggVisible,
    selectPreAggregateCheck,
    useExplorerSelector,
} from '../features/explorer/store';
import { useExplorerQuery } from '../hooks/useExplorerQuery';
import { usePreAggregateCacheEnabled } from '../hooks/usePreAggregateCacheEnabled';
import { formatTileMissReason } from './common/Dashboard/PreAggregateAuditIndicator.utils';

const PreAggregateStatusBadge: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const preAggregateCheck = useExplorerSelector(selectPreAggregateCheck);
    const preAggVisible = useExplorerSelector(selectPreAggVisible);
    const [preAggCacheEnabled] = usePreAggregateCacheEnabled();
    const { queryResults } = useExplorerQuery();


    const resultsPreAggregate = queryResults.metadata?.preAggregate;

    const status = useMemo<{
        color: string;
        tooltip: string;
        icon: 'bolt' | 'bolt-off';
    } | null>(() => {
        if (!preAggVisible) return null;

        if (preAggregateCheck.status === 'error') {
            return {
                color: 'red',
                tooltip: preAggregateCheck.message,
                icon: 'bolt-off',
            };
        }

        if (preAggregateCheck.status !== 'ready') {
            return null;
        }

        const { result } = preAggregateCheck;

        if (result.hit) {
            if (resultsPreAggregate?.fallbackReason != null) {
                return {
                    color: 'orange',
                    tooltip: shuziBiTranslate("lightdash:template_51ed9f88459f", {v0: String(result.preAggregateName)}),
                    icon: 'bolt-off',
                };
            }
            return {
                color: 'green',
                tooltip: shuziBiTranslate("lightdash:template_9a4e3d06ca3f", {v0: String(result.preAggregateName)}),
                icon: 'bolt',
            };
        }

        if (
            !preAggCacheEnabled &&
            result.reason.reason === PreAggregateMissReason.USER_BYPASS
        ) {
            return {
                color: 'yellow',
                tooltip: 'Pre-aggregate bypassed by user',
                icon: 'bolt-off',
            };
        }

        if (!preAggCacheEnabled) {
            return null;
        }

        return {
            color: 'gray',
            tooltip: shuziBiTranslate("lightdash:template_be068b3b0257", {v0: String(formatTileMissReason(result.reason))}),
            icon: 'bolt',
        };
    }, [
        preAggVisible,
        preAggregateCheck,
        preAggCacheEnabled,
        resultsPreAggregate,
    , shuziBiLocale]);

    if (!status) return null;

    const Icon = status.icon === 'bolt-off' ? IconBoltOff : IconBolt;

    return (
        <Tooltip label={status.tooltip} position="bottom">
            <ThemeIcon
                size="xs"
                radius="xl"
                color={status.color}
                pos="absolute"
                top={-6}
                right={-6}
                style={{ zIndex: 1 }}
            >
                <Icon size={10} />
            </ThemeIcon>
        </Tooltip>
    );
});

export default PreAggregateStatusBadge;
