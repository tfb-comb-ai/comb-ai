// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ChartType,
    FeatureFlags,
    getAppDisplayName,
    type DataAppVizOptionValues,
    type ItemsMap,
} from '@lightdash/common';
import { Button, Group } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query-v4';
import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import { useCanCreateDataApp } from '../../../features/apps/hooks/useCanCreateDataApp';
import { useCanEditDataApp } from '../../../features/apps/hooks/useCanEditDataApp';
import { useDeleteApp } from '../../../features/apps/hooks/useDeleteApp';
import { useChartTypeBuilderWorkspace } from '../../../features/chartTypes/builder/useChartTypeBuilderWorkspace';
import { type VizBuildRequest } from '../../../features/chartTypes/hooks/useDataAppVizBuild';
import { useDataAppVizResolvedColors } from '../../../features/chartTypes/hooks/useDataAppVizResolvedColors';
import {
    buildExplorerVizContext,
    resolveExplorerVizFieldMapping,
} from '../../../features/chartTypes/utils/explorerVizContext';
import { vizBuildSampleRows } from '../../../features/chartTypes/utils/vizBuildSampleRows';
import {
    explorerActions,
    selectChartConfig,
    selectSavedChart,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import useHealth from '../../../hooks/health/useHealth';
import useToaster from '../../../hooks/toaster/useToaster';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import { type ChartTypeAuthoringState } from '../../../providers/Explorer/types';
import Callout from '../../common/Callout';
import { CHART_GALLERY_SIDEBAR_TITLE_ID } from '../../common/ChartGallery/ChartGalleryContext';
import MantineModal from '../../common/MantineModal';
import { useSelectProjectChartType } from '../../VisualizationConfigs/CustomChartType/useSelectProjectChartType';
import { useDirtyPivotConfiguration } from '../VisualizationCard/useDirtyPivotConfiguration';
import { useExplorerChartColorPalette } from '../VisualizationCard/useExplorerChartColorPalette';
import { useExplorerResultsData } from '../VisualizationCard/useExplorerResultsData';
import VisualizationWarning from '../VisualizationCard/VisualizationWarning';
import classes from './ExplorerChartTypeAuthoring.module.css';
import ExplorerChartTypeAuthoringView from './ExplorerChartTypeAuthoringView';


const NO_ITEMS: ItemsMap = {};
const NO_OPTIONS: DataAppVizOptionValues = {};

type Props = {
    authoring: ChartTypeAuthoringState;
};



const ExplorerChartTypeAuthoring: FC<Props> = ({ authoring }) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const dispatch = useExplorerDispatch();
    const queryClient = useQueryClient();
    const { showToastError, showToastSuccess } = useToaster();
    const selectProjectChartType = useSelectProjectChartType();
    const { mutate: deleteApp } = useDeleteApp();

    const { resultsData, isLoadingQueryResults } = useExplorerResultsData();

    useEffect(() => {
        resultsData.setFetchAll(true);
    }, [resultsData]);
    const itemsMap = resultsData.fields ?? NO_ITEMS;
    const savedChart = useExplorerSelector(selectSavedChart);



    const health = useHealth();
    const dirtyPivotConfiguration = useDirtyPivotConfiguration();

    const workspace = useChartTypeBuilderWorkspace({
        projectUuid,
        dataAppVizUuid: authoring.dataAppVizUuid,


        creationExperience: 'explorer_chart_config',
        itemsMap,
        chartReference: savedChart
            ? { uuid: savedChart.uuid, includeSampleData: false }
            : undefined,
    });
    const { build, dataAppViz, dataAppVizUuid, history } = workspace;


    useEffect(() => {
        if (authoring.dataAppVizUuid === null && build.appUuid) {
            dispatch(explorerActions.claimChartTypeAuthoringViz(build.appUuid));
        }
    }, [authoring.dataAppVizUuid, build.appUuid, dispatch]);



    useEffect(() => {
        dispatch(
            explorerActions.viewChartTypeAuthoringVersion(
                workspace.viewedVersion,
            ),
        );
    }, [workspace.viewedVersion, dispatch]);

    const chartConfig = useExplorerSelector(selectChartConfig);
    const chartUsesThisType =
        chartConfig.type === ChartType.DATA_APP_VIZ &&
        dataAppVizUuid !== null &&
        chartConfig.config?.dataAppVizUuid === dataAppVizUuid;
    const chartTypeConfig =
        chartUsesThisType && chartConfig.type === ChartType.DATA_APP_VIZ
            ? (chartConfig.config ?? null)
            : null;


    const boundUuid = useRef<string | null>(null);
    useEffect(() => {
        if (!dataAppViz?.schema || dataAppVizUuid === null) return;


        if (itemsMap === NO_ITEMS) return;
        if (chartUsesThisType || boundUuid.current === dataAppVizUuid) return;
        boundUuid.current = dataAppVizUuid;
        selectProjectChartType(dataAppViz, itemsMap);
    }, [
        dataAppViz,
        dataAppVizUuid,
        chartUsesThisType,
        itemsMap,
        selectProjectChartType,
    ]);


    const cleanupAbandonedTypeRef = useRef<() => void>(() => {});


    const dataAppsFlag = useServerFeatureFlag(FeatureFlags.EnableDataApps);
    const canCreate = useCanCreateDataApp(projectUuid);
    const canEdit = useCanEditDataApp(projectUuid, {
        spaceUuid: dataAppViz?.spaceUuid ?? null,
        createdByUserUuid: dataAppViz?.createdByUserUuid ?? null,
    });
    const isForbidden =
        (!dataAppsFlag.isLoading && !dataAppsFlag.data?.enabled) ||
        (dataAppVizUuid === null && !canCreate) ||
        (dataAppViz !== undefined && !canEdit) ||
        (dataAppViz !== undefined && dataAppViz.registrySlug !== null);
    useEffect(() => {
        if (!isForbidden) return;
        showToastError({ title: shuziBiTranslate("lightdash:ui_you_cannot_author_this_chart_type_b944c313") });

        cleanupAbandonedTypeRef.current();
        dispatch(explorerActions.cancelChartTypeAuthoring());
    }, [isForbidden, showToastError, dispatch]);

    const colorPalette = useExplorerChartColorPalette(projectUuid);
    const schema = dataAppViz?.schema ?? null;
    const persistedFieldMapping = chartTypeConfig?.fieldMapping ?? null;
    const optionValues = chartTypeConfig?.optionValues ?? NO_OPTIONS;
    const previewFieldMapping = useMemo(
        () =>
            schema
                ? resolveExplorerVizFieldMapping({
                      schema,
                      itemsMap,
                      persistedFieldMapping,
                  })
                : {},
        [schema, itemsMap, persistedFieldMapping],
    );
    const latestReadySchema =
        workspace.history.versions.find(
            (version) =>
                version.version === workspace.history.latestReadyVersion,
        )?.resources?.vizSchema ??
        (workspace.viewedVersion === null && !workspace.isFetchingSchema
            ? schema
            : null);
    const buildFieldMapping = useMemo(
        () =>
            latestReadySchema
                ? resolveExplorerVizFieldMapping({
                      schema: latestReadySchema,
                      itemsMap,
                      persistedFieldMapping,
                  })
                : {},
        [latestReadySchema, itemsMap, persistedFieldMapping],
    );
    const buildContext: VizBuildRequest['context'] = latestReadySchema
        ? { schema: latestReadySchema, fieldMapping: buildFieldMapping }
        : undefined;
    const sampleRows = useMemo(
        () => vizBuildSampleRows(resultsData.rows ?? [], buildFieldMapping),
        [resultsData.rows, buildFieldMapping],
    );
    const resolvedColors = useDataAppVizResolvedColors({
        itemsMap,
        rows: resultsData.rows,
        fieldMapping: previewFieldMapping,
        pivotDetails: resultsData.pivotDetails ?? null,
        colorPalette,
    });
    const previewContext = useMemo(
        () =>
            schema
                ? buildExplorerVizContext({
                      schema,
                      itemsMap,
                      persistedFieldMapping,
                      rows: resultsData.rows,
                      pivotDetails: resultsData.pivotDetails ?? null,
                      colorPalette,
                      optionValues,
                      resolvedColors,
                  })
                : null,
        [
            schema,
            itemsMap,
            persistedFieldMapping,
            resultsData.rows,
            resultsData.pivotDetails,
            colorPalette,
            optionValues,
            resolvedColors,
        ],
    );


    const focusSidebar = () =>
        requestAnimationFrame(() =>
            document.getElementById(CHART_GALLERY_SIDEBAR_TITLE_ID)?.focus(),
        );



    const [isExitConfirmOpen, setIsExitConfirmOpen] = useState(false);

    const exitDiscardsBuild = build.isBuilding && build.draft !== null;
    const cleanupAbandonedType = () => {
        if (exitDiscardsBuild && build.discard) {

            build.discard();
        } else if (
            projectUuid &&
            authoring.createdInSession &&
            dataAppVizUuid !== null &&
            history.latestReadyVersion === null
        ) {

            deleteApp({
                projectUuid,
                appUuid: dataAppVizUuid,
                successTitle: 'Chart type discarded',
            });
        }
    };
    cleanupAbandonedTypeRef.current = cleanupAbandonedType;
    const performExit = () => {
        if (chartUsesThisType && dataAppVizUuid !== null) {



            void queryClient.invalidateQueries({
                queryKey: [
                    'data-app-viz-render-metadata',
                    projectUuid,
                    dataAppVizUuid,
                ],
            });
            void queryClient.invalidateQueries({ queryKey: ['data-app-vizs'] });
            const typeName = dataAppViz
                ? getAppDisplayName(dataAppViz.name, dataAppViz.dataAppVizUuid)
                : 'this chart type';
            showToastSuccess({
                title: shuziBiTranslate("lightdash:template_8ef33192fef3", {v0: String(typeName), v1: String((history.latestReadyVersion !== null ? ` v${history.latestReadyVersion}` : ''))}),
            });
            dispatch(explorerActions.finishChartTypeAuthoring());
        } else {
            cleanupAbandonedType();
            dispatch(explorerActions.cancelChartTypeAuthoring());
        }
        focusSidebar();
    };
    const handleDone = () => {
        if (build.isBuilding) {
            setIsExitConfirmOpen(true);
            return;
        }
        performExit();
    };



    const handleDetailsSaved = () => {
        void queryClient.invalidateQueries({
            queryKey: ['data-app-viz', projectUuid, dataAppVizUuid],
        });
        void queryClient.invalidateQueries({ queryKey: ['data-app-vizs'] });
    };

    if (!projectUuid) return null;

    return (
        <>


            <MantineModal
                opened
                onClose={handleDone}
                title={shuziBiTranslate("lightdash:ui_chart_studio_2dad55da")}
                fullScreen
                withCloseButton={false}
                cancelLabel={false}
                modalRootProps={{ closeOnClickOutside: false }}
                modalHeaderProps={{
                    className: classes.visuallyHiddenModalHeader,
                }}
                modalBodyProps={{ px: 0, py: 0 }}
            >
                <ExplorerChartTypeAuthoringView
                    projectUuid={projectUuid}
                    app={
                        dataAppViz
                            ? {
                                  appUuid: dataAppViz.dataAppVizUuid,
                                  name: dataAppViz.name,
                                  description: dataAppViz.description,
                                  icon: dataAppViz.icon,
                              }
                            : null
                    }
                    upgrade={
                        dataAppVizUuid !== null &&
                        history.latestReadyVersion !== null
                            ? {
                                  ...workspace.sdkUpgradeOffer,
                                  disabled: workspace.isBuilding,
                              }
                            : null
                    }
                    workspace={workspace}
                    previewContext={previewContext}
                    sampleRows={sampleRows}
                    buildContext={buildContext}
                    warning={
                        <VisualizationWarning
                            dirtyPivotConfiguration={dirtyPivotConfiguration}
                            chartConfig={chartConfig}
                            resultsData={resultsData}
                            isLoading={isLoadingQueryResults}
                            maxColumnLimit={
                                health.data?.pivotTable?.maxColumnLimit
                            }
                        />
                    }
                    onDetailsSaved={handleDetailsSaved}
                    onDone={handleDone}
                />
            </MantineModal>
            {isExitConfirmOpen && (
                <MantineModal
                    opened
                    onClose={() => setIsExitConfirmOpen(false)}
                    title={shuziBiTranslate("lightdash:ui_build_in_progress_80d07ecb")}
                >
                    <Callout
                        variant={exitDiscardsBuild ? 'danger' : 'info'}
                        mb="md"
                    >
                        {exitDiscardsBuild
                            ? 'Leaving now discards the build that is still running.'
                            : 'The build keeps running and lands in version history when it finishes.'}
                    </Callout>
                    <Group justify="flex-end">
                        <Button
                            variant="default"
                            onClick={() => setIsExitConfirmOpen(false)}
                        > <ShuziBiText i18nKey="lightdash:ui_keep_building_34b7f06e" /> </Button>
                        <Button
                            color={exitDiscardsBuild ? 'red' : undefined}
                            onClick={() => {
                                setIsExitConfirmOpen(false);
                                performExit();
                            }}
                        >
                            {exitDiscardsBuild ? 'Discard and leave' : shuziBiTranslate("lightdash:ui_leave_5a71afd4")}
                        </Button>
                    </Group>
                </MantineModal>
            )}
        </>
    );
};

export default ExplorerChartTypeAuthoring;
