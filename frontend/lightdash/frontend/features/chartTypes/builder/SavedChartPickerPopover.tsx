// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Box, Popover, Text } from '@mantine/core';
import { type FC, type ReactNode } from 'react';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import {
    QueryPickerView,
    type SelectedChart,
    type SelectedDashboard,
} from '../../apps/AppResourcePicker';
import { useAttachResourceLink } from '../../apps/hooks/useAttachResourceLink';
import { SAVED_CHART_PREVIEW_ROW_LIMIT } from '../utils/savedChartPreviewQuery';
import classes from './SavedChartPickerPopover.module.css';
import { type PickedSavedChart } from './savedChartSource';

const noop = () => {};

type Props = {

    children: ReactNode;
    opened: boolean;
    onOpenedChange: (opened: boolean) => void;

    attached: PickedSavedChart | null;
    onPick: (chart: PickedSavedChart) => void;
    position?: 'top-start' | 'bottom-end';
};






const SavedChartPickerPopover: FC<Props> = ({
    children,
    opened,
    onOpenedChange,
    attached,
    onPick,
    position = 'bottom-end',
}) => {
    const projectUuid = useProjectUuid();
    const pick = (chart: PickedSavedChart) => {
        onPick(chart);
        onOpenedChange(false);
    };
    const { attachFromLink, isResolvingLink } = useAttachResourceLink({
        projectUuid,
        onSelectChart: (chart: SelectedChart) =>
            pick({ uuid: chart.uuid, name: chart.name }),
        onSelectDashboard: (_dashboard: SelectedDashboard) => noop(),
    });

    return (
        <Popover
            opened={opened}
            onChange={onOpenedChange}
            position={position}
            offset={6}
            trapFocus
        >
            <Popover.Target>{children}</Popover.Target>
            <Popover.Dropdown className={classes.dropdown} p={0}>
                <Box pt="xs">
                    <QueryPickerView
                        selectedCharts={
                            attached
                                ? [
                                      {
                                          uuid: attached.uuid,
                                          name: attached.name,
                                          includeSampleData: false,
                                          linkLive: false,
                                      },
                                  ]
                                : []
                        }
                        onSelect={(chart) =>
                            pick({ uuid: chart.uuid, name: chart.name })
                        }
                        onDeselect={() => onOpenedChange(false)}
                        onDone={() => onOpenedChange(false)}
                        enabled={opened}
                        attachFromLink={attachFromLink}
                        isResolvingLink={isResolvingLink}
                        footer={
                            <Text fz="xs" c="dimmed" w="100%"> <ShuziBiText i18nKey="lightdash:ui_picking_a_chart_runs_its_query_up_to_f6d66336" />{' '}
                                {SAVED_CHART_PREVIEW_ROW_LIMIT} <ShuziBiText i18nKey="lightdash:ui_rows_0a8bf4a1" /> </Text>
                        }
                    />
                </Box>
            </Popover.Dropdown>
        </Popover>
    );
};

export default SavedChartPickerPopover;
