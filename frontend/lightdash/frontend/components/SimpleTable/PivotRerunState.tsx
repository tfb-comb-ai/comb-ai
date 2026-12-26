// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Button } from '@mantine/core';
import { IconRefresh } from '@tabler/icons-react';
import { useCallback, type FC } from 'react';
import { useExplorerQuery } from '../../hooks/useExplorerQuery';
import useTracking from '../../providers/Tracking/useTracking';
import { EventName } from '../../types/Events';
import MantineIcon from '../common/MantineIcon';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';

const PivotRerunState: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { isLoading, fetchResults } = useExplorerQuery();
    const { track } = useTracking();

    const onClick = useCallback(() => {
        fetchResults();
        track({ name: EventName.RUN_QUERY_BUTTON_CLICKED });
    }, [fetchResults, track]);

    return (
        <SuboptimalState
            icon={IconRefresh}
            title={shuziBiTranslate("lightdash:ui_run_query_to_see_your_pivot_table_6f714637")}
            description={shuziBiTranslate("lightdash:ui_you_ve_changed_the_pivot_configuration_re_run_the_query_to_load_the_pivoted_results_4c7030b1")}
            action={
                <Button
                    size="xs"
                    leftSection={<MantineIcon icon={IconRefresh} />}
                    loading={isLoading}
                    onClick={onClick}
                > <ShuziBiText i18nKey="lightdash:ui_run_query_60a792d2" /> </Button>
            }
        />
    );
};

export default PivotRerunState;
