// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { type DashboardChartTile, type SavedChart } from '@lightdash/common';
import { Menu } from '@mantine/core';
import { IconFilePencil } from '@tabler/icons-react';
import { type FC } from 'react';
import useDashboardStorage from '../../hooks/dashboard/useDashboardStorage';
import { useChartPermissions } from '../../hooks/useChartPermissions';
import { useContentAuthoringEnabled } from '../../hooks/useContentAuthoringEnabled';
import { useProjectUrlIdentifier } from '../../hooks/useProjectRoute';
import useApp from '../../providers/App/useApp';
import { useDashboardChartEdit } from '../../providers/Dashboard/useDashboardChartEdit';
import useDashboardContext from '../../providers/Dashboard/useDashboardContext';
import LinkMenuItem, { type LinkMenuItemProps } from '../common/LinkMenuItem';
import MantineIcon from '../common/MantineIcon';

type Props = LinkMenuItemProps & {
    tile: DashboardChartTile;
    chartSlug?: string;




    chart?: SavedChart;
};

const EditChartMenuItem: FC<Props> = ({ tile, chartSlug, chart, ...props }) => {
    const authoringEnabled = useContentAuthoringEnabled();
    const { user } = useApp();
    const dashboardTiles = useDashboardContext((c) => c.dashboardTiles);
    const filtersFromContext = useDashboardContext((c) => c.dashboardFilters);
    const haveTilesChanged = useDashboardContext((c) => c.haveTilesChanged);
    const haveFiltersChanged = useDashboardContext((c) => c.haveFiltersChanged);
    const dashboard = useDashboardContext((c) => c.dashboard);
    const activeTab = useDashboardContext((c) => c.activeTab);
    const dashboardTabs = useDashboardContext((c) => c.dashboardTabs);

    const { storeDashboard } = useDashboardStorage();
    const onEditChart = useDashboardChartEdit();

    const projectUrlIdentifier = useProjectUrlIdentifier();

    const userCanManageExplore = user.data?.ability?.can('manage', 'Explore');


    const { canMutateVerification } = useChartPermissions(chart);

    if (!authoringEnabled) return null;

    if (!tile.properties.savedChartUuid || !userCanManageExplore) return null;


    if (onEditChart && chart && canMutateVerification) {
        return (
            <Menu.Item
                display={authoringEnabled ? undefined : 'none'}
                leftSection={<MantineIcon icon={IconFilePencil} />}
                onClick={() => onEditChart(chart)}
                disabled={props.disabled}
            > <ShuziBiText i18nKey="lightdash:ui_edit_chart_69cde393" /> </Menu.Item>
        );
    }

    return (
        <LinkMenuItem
            leftSection={<MantineIcon icon={IconFilePencil} />}
            onClick={() => {
                if (tile.properties.belongsToDashboard) {
                    storeDashboard(
                        dashboardTiles,
                        filtersFromContext,
                        haveTilesChanged,
                        haveFiltersChanged,
                        dashboard?.uuid,
                        dashboard?.name,
                        activeTab?.uuid,
                        dashboardTabs,
                        dashboard?.slug,
                    );
                }
            }}
            href={`/projects/${projectUrlIdentifier}/saved/${chartSlug ?? tile.properties.savedChartUuid}/edit?fromDashboard=${dashboard?.uuid}`}
            {...props}
        > <ShuziBiText i18nKey="lightdash:ui_edit_chart_69cde393" /> </LinkMenuItem>
    );
};

export default EditChartMenuItem;
