// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Switch, Tooltip, type MantineSize } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { memo, type FC } from 'react';
import { AUTO_FETCH_ENABLED_DEFAULT, AUTO_FETCH_ENABLED_KEY } from './defaults';

const AutoFetchResultsSwitch: FC<{ size?: MantineSize }> = memo(({ size }) => {
const shuziBiLocale = shuziBiUseLocale();

    const [autoFetchEnabled, setAutoFetchEnabled] = useLocalStorage({
        key: AUTO_FETCH_ENABLED_KEY,
        defaultValue: AUTO_FETCH_ENABLED_DEFAULT,
    });

    return (
        <Tooltip
            label={shuziBiTranslate("lightdash:ui_automatically_re_run_query_on_change_e_g_add_fields_change_sort_8933bfa3")}
            position="bottom"
            refProp="rootRef"
        >
            <Switch
                size={size}
                label={shuziBiTranslate("lightdash:ui_auto_fetch_results_b36fa049")}
                checked={autoFetchEnabled}
                onChange={() => setAutoFetchEnabled(!autoFetchEnabled)}

                thumbIcon={<></>}
            />
        </Tooltip>
    );
});

export default AutoFetchResultsSwitch;
