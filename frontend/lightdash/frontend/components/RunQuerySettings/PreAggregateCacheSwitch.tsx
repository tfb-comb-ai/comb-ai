// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Switch, Tooltip, type MantineSize } from '@mantine/core';
import { memo, useCallback, type FC } from 'react';
import {
    explorerActions,
    useExplorerDispatch,
} from '../../features/explorer/store';
import { usePreAggregateCacheEnabled } from '../../hooks/usePreAggregateCacheEnabled';

type Props = { size?: MantineSize };

const PreAggregateCacheSwitch: FC<Props> = memo(({ size }) => {
const shuziBiLocale = shuziBiUseLocale();

    const dispatch = useExplorerDispatch();
    const [enabled, setEnabled] = usePreAggregateCacheEnabled();

    const handleToggle = useCallback(() => {
        setEnabled(!enabled);
        dispatch(explorerActions.requestQueryExecution());
    }, [dispatch, enabled, setEnabled]);

    return (
        <Tooltip
            label={shuziBiTranslate("lightdash:ui_route_queries_through_pre_aggregate_cache_when_available_f383b1cc")}
            position="bottom"
            refProp="rootRef"
        >
            <Switch
                size={size}
                label={shuziBiTranslate("lightdash:ui_use_pre_aggregate_cache_670a68d9")}
                checked={enabled}
                onChange={handleToggle}
                thumbIcon={<></>}
            />
        </Tooltip>
    );
});

export default PreAggregateCacheSwitch;
