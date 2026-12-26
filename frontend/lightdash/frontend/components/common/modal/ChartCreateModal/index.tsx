// @ts-nocheck
import {
    type CreateSavedChartVersion,
    type SavedChart,
} from '@lightdash/common';
import { IconChartBar } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import useDashboardStorage from '../../../../hooks/dashboard/useDashboardStorage';
import { useContentAuthoringEnabled } from '../../../../hooks/useContentAuthoringEnabled';
import { useProjectUuid } from '../../../../hooks/useProjectUuid';
import { useModalHostedDashboard } from '../../../../providers/Explorer/useIsModalHosted';
import MantineModal, { type MantineModalProps } from '../../MantineModal';
import { SaveToDashboard } from './SaveToDashboard';
import { SaveToSpaceOrDashboard } from './SaveToSpaceOrDashboard';
import { type ChartMetadata } from './types';

interface ChartCreateModalProps extends Pick<
    MantineModalProps,
    'opened' | 'onClose'
> {
    savedData: CreateSavedChartVersion;
    defaultSpaceUuid?: string;
    onConfirm: (savedChart: SavedChart) => void;
    chartMetadata?: ChartMetadata;





    forceSpaceOrDashboardChoice?: boolean;





    isSaveAs?: boolean;
    redirectOnSuccess?: boolean;
    showViewChartAction?: boolean;
    forcedSpaceUuid?: string;

    colorPaletteUuid?: string | null;
}

enum SaveMode {
    DEFAULT = 'DEFAULT',
    TO_DASHBOARD = 'TO_DASHBOARD',
}

const ChartCreateModal: FC<ChartCreateModalProps> = ({
    savedData,
    opened,
    onClose,
    defaultSpaceUuid,
    onConfirm,
    chartMetadata,
    forceSpaceOrDashboardChoice = false,
    isSaveAs = false,
    redirectOnSuccess = true,
    showViewChartAction = true,
    forcedSpaceUuid,
    colorPaletteUuid,
}) => {
    const authoringEnabled = useContentAuthoringEnabled();

    const [spaceUuid] = useState(defaultSpaceUuid);

    const { getEditingDashboardInfo } = useDashboardStorage();
    const hostDashboard = useModalHostedDashboard();
    const [storedDashboardInfo, setEditingDashboardInfo] = useState(() =>
        getEditingDashboardInfo(),
    );


    const editingDashboardInfo = useMemo(
        () =>
            hostDashboard
                ? {
                      name: hostDashboard.name,
                      dashboardUuid: hostDashboard.uuid,
                      dashboardSlug: null,
                      activeTabUuid: null,
                  }
                : storedDashboardInfo,
        [hostDashboard, storedDashboardInfo],
    );

    useEffect(() => {
        if (opened) {
            setEditingDashboardInfo(getEditingDashboardInfo());
        }
    }, [opened, getEditingDashboardInfo]);

    const saveMode = useMemo(() => {
        if (forceSpaceOrDashboardChoice) {
            return SaveMode.DEFAULT;
        }
        if (editingDashboardInfo.name && editingDashboardInfo.dashboardUuid) {
            return SaveMode.TO_DASHBOARD;
        }
        return SaveMode.DEFAULT;
    }, [editingDashboardInfo, forceSpaceOrDashboardChoice]);

    const projectUuid = useProjectUuid();

    const getModalTitle = useCallback(() => {
        if (isSaveAs) {
            return 'Save as new chart';
        }
        if (saveMode === SaveMode.TO_DASHBOARD) {
            return `Save chart to "${editingDashboardInfo.name}"`;
        }
        return 'Save chart';
    }, [saveMode, editingDashboardInfo, isSaveAs]);

    const originatingDashboard =
        isSaveAs &&
        editingDashboardInfo.dashboardUuid &&
        editingDashboardInfo.name
            ? {
                  dashboardUuid: editingDashboardInfo.dashboardUuid,
                  dashboardName: editingDashboardInfo.name,
              }
            : null;

    if (!authoringEnabled) return null;

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={getModalTitle()}
            icon={IconChartBar}
            cancelLabel={false}
            modalBodyProps={{ px: 0, py: 0 }}
        >
            {saveMode === SaveMode.TO_DASHBOARD && (
                <SaveToDashboard
                    projectUuid={projectUuid}
                    dashboardName={editingDashboardInfo.name}
                    dashboardUuid={editingDashboardInfo.dashboardUuid}
                    savedData={savedData}
                    colorPaletteUuid={colorPaletteUuid}
                    onClose={onClose}
                    defaults={chartMetadata}
                />
            )}

            {saveMode === SaveMode.DEFAULT && (
                <SaveToSpaceOrDashboard
                    projectUuid={projectUuid}
                    savedData={savedData}
                    colorPaletteUuid={colorPaletteUuid}
                    onConfirm={onConfirm}
                    onClose={onClose}
                    defaultSpaceUuid={spaceUuid}
                    forcedSpaceUuid={forcedSpaceUuid}
                    dashboardInfoFromSavedData={{
                        dashboardName: savedData.dashboardName ?? null,
                        dashboardUuid: savedData.dashboardUuid ?? null,
                    }}
                    originatingDashboard={originatingDashboard}
                    chartMetadata={chartMetadata}
                    redirectOnSuccess={redirectOnSuccess}
                    showViewChartAction={showViewChartAction}
                />
            )}
        </MantineModal>
    );
};

export default ChartCreateModal;
