// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { ActionIcon, Tooltip } from '@mantine/core';
import { IconArrowsDiagonal } from '@tabler/icons-react';
import { useCallback, type FC } from 'react';
import { createPortal } from 'react-dom';
import {
    selectIsChartTypeAuthoring,
    selectSavedChart,
    selectUnsavedChartVersionForSave,
    useExplorerSelector,
    useExplorerStore,
} from '../../features/explorer/store';
import { getSavedChartEditUrlFromCreateSavedChartVersion } from '../../hooks/useExplorerRoute';
import { usePortalTargetById } from '../../hooks/usePortalTargetById';
import { useVerificationSavePrompt } from '../../hooks/useVerificationSavePrompt';
import { useModalHostedDashboard } from '../../providers/Explorer/useIsModalHosted';
import MantineIcon from '../common/MantineIcon';
import { useMantineModalClose } from '../common/MantineModal/useMantineModalClose';
import ChartActionsMenu from '../Explorer/SavedChartsHeader/ChartActionsMenu';
import ChartEditActions from '../Explorer/SavedChartsHeader/ChartEditActions';
import { DashboardChartEditorActionsPortalId } from './constants';

type Props = {

    onOpenChartPage: (target: { pathname: string; search: string }) => void;
    onOpenVersionHistory: () => void;
    onDeleted: () => void;
};







const DashboardChartEditorHeaderActions: FC<Props> = ({
    onOpenChartPage,
    onOpenVersionHistory,
    onDeleted,
}) => {
const shuziBiLocale = shuziBiUseLocale();


    const { requestClose } = useMantineModalClose();
    const savedChart = useExplorerSelector(selectSavedChart);
    const isChartTypeAuthoring = useExplorerSelector(
        selectIsChartTypeAuthoring,
    );
    const verificationSavePrompt = useVerificationSavePrompt(savedChart);
    const dashboard = useModalHostedDashboard();



    const store = useExplorerStore();
    const handleOpenChartPage = useCallback(() => {
        if (!savedChart) return;
        onOpenChartPage(
            getSavedChartEditUrlFromCreateSavedChartVersion({
                projectUuid: savedChart.projectUuid,
                chartSlug: savedChart.slug,
                createSavedChart: selectUnsavedChartVersionForSave(
                    store.getState(),
                ),
                fromDashboardUuid: dashboard?.uuid ?? null,
            }),
        );
    }, [savedChart, store, dashboard?.uuid, onOpenChartPage]);

    const target = usePortalTargetById(DashboardChartEditorActionsPortalId);

    if (!target || !savedChart) return null;

    return createPortal(
        <ChartEditActions
            disabled={isChartTypeAuthoring}
            verificationSavePrompt={verificationSavePrompt}
            cancelLabel={shuziBiTranslate("lightdash:native_filters_actions_cancel")}
            cancelDisabled={isChartTypeAuthoring}
            onCancel={requestClose}
            trailing={
                <Tooltip label={shuziBiTranslate("lightdash:ui_open_chart_page_290da5c9")} position="bottom">
                    <ActionIcon
                        variant="default"
                        aria-label={shuziBiTranslate("lightdash:ui_open_chart_page_290da5c9")}
                        onClick={handleOpenChartPage}
                    >
                        <MantineIcon icon={IconArrowsDiagonal} />
                    </ActionIcon>
                </Tooltip>
            }
        >
            <ChartActionsMenu
                host="modal"
                onOpenVersionHistory={onOpenVersionHistory}
                onDeleted={onDeleted}
            />
        </ChartEditActions>,
        target,
    );
};

export default DashboardChartEditorHeaderActions;
