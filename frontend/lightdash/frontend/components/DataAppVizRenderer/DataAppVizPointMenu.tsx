// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type MetricQuery } from '@lightdash/common';
import { Box, Menu, Portal } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { IconCopy } from '@tabler/icons-react';
import { type FC } from 'react';
import { FilterDashboardTo } from '../../features/dashboardFilters/FilterDashboardTo';
import useToaster from '../../hooks/toaster/useToaster';
import MantineIcon from '../common/MantineIcon';
import { UnderlyingDataMenuItem } from '../DashboardTiles/UnderlyingDataMenuItem';
import DrillDownMenuItem from '../MetricQueryData/DrillDownMenuItem';
import classes from './DataAppVizRenderer.module.css';
import { type VizPointMenuState } from './vizPointMenuConfig';

type Props = {
    state: VizPointMenuState;
    onClose: () => void;
    metricQuery: MetricQuery | undefined;

    showUnderlyingData: boolean;
    onViewUnderlyingData: () => void;

    showFilters: boolean;
    trackingData: {
        organizationId: string | undefined;
        userId: string | undefined;
        projectId: string | undefined;
    };
};



const DataAppVizPointMenu: FC<Props> = ({
    state,
    onClose,
    metricQuery,
    showUnderlyingData,
    onViewUnderlyingData,
    showFilters,
    trackingData,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess } = useToaster();
    const clipboard = useClipboard({ timeout: 200 });



    const hasPrecedingSection =
        state.copyValue !== undefined ||
        (showUnderlyingData && !!metricQuery) ||
        !!state.drillConfig;

    const handleCopy = () => {
        if (state.copyValue !== undefined) {
            clipboard.copy(state.copyValue);
            showToastSuccess({ title: shuziBiTranslate("lightdash:ui_copied_to_clipboard_e287255d") });
        }
        onClose();
    };

    return (
        <>


            <Portal>
                <Box
                    data-point-menu-backdrop
                    className={classes.pointMenuBackdrop}
                    pos="fixed"
                    inset={0}
                    onClick={onClose}
                    onContextMenu={(event) => {
                        event.preventDefault();
                        onClose();
                    }}
                />
            </Portal>
            <Menu
                opened
                onClose={onClose}
                closeOnItemClick
                closeOnEscape
                position="right-start"
                offset={{ mainAxis: 0, crossAxis: 0 }}
            >
                <Portal>
                    <Menu.Target>
                        <Box
                            pos="absolute"
                            left={`${state.position.left}px`}
                            top={`${state.position.top}px`}
                        />
                    </Menu.Target>
                </Portal>
                <Menu.Dropdown>
                    {state.copyValue !== undefined && (
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconCopy} />}
                            onClick={handleCopy}
                        > <ShuziBiText i18nKey="lightdash:ui_copy_value_1c8434d7" /> </Menu.Item>
                    )}
                    {showUnderlyingData && metricQuery && (
                        <UnderlyingDataMenuItem
                            metricQuery={metricQuery}
                            onViewUnderlyingData={() => {
                                onViewUnderlyingData();
                                onClose();
                            }}
                        />
                    )}
                    {state.drillConfig && (
                        <DrillDownMenuItem
                            {...state.drillConfig}
                            trackingData={trackingData}
                        />
                    )}
                    {showFilters && state.filters.length > 0 && (
                        <FilterDashboardTo
                            filters={state.filters}
                            withDivider={hasPrecedingSection}
                        />
                    )}
                </Menu.Dropdown>
            </Menu>
        </>
    );
};

export default DataAppVizPointMenu;
