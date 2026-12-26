// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    FeatureFlags,
    isOfficialChartType,
    type ChartType,
} from '@lightdash/common';
import {
    ActionIcon,
    Anchor,
    Group,
    Stack,
    Text,
    Tooltip,
    UnstyledButton,
} from '@mantine/core';
import {
    IconArrowLeft,
    IconLayoutSidebarRightCollapse,
    IconSettings,
} from '@tabler/icons-react';
import { useEffect, useRef, type FC } from 'react';
import { useCanEditDataAppChecker } from '../../../features/apps/hooks/useCanEditDataApp';
import { useDataAppVisualization } from '../../../features/chartTypes/hooks/useDataAppVisualization';
import {
    explorerActions,
    selectChartSidebarStep,
    selectIsChartTypeAuthoring,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import {
    CHART_GALLERY_SEARCH_ID,
    CHART_GALLERY_SIDEBAR_TITLE_ID,
    ChartGalleryContext,
} from '../../common/ChartGallery/ChartGalleryContext';
import MantineIcon from '../../common/MantineIcon';
import { isDataAppVizVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import VisualizationConfig from '../VisualizationCard/VisualizationConfig';
import ExplorerChartTypeGallery, {
    ChartTypeThumbnail,
} from './ChartTypeGallery';
import classes from './ExplorerChartSidebar.module.css';
import { useChartTypeOptions } from './useChartTypeOptions';

type Props = {
    chartType: ChartType;
    onClose: () => void;
};

const ExplorerChartSidebar: FC<Props> = ({ chartType, onClose }) => {
const shuziBiLocale = shuziBiUseLocale();


    const step = useExplorerSelector(selectChartSidebarStep);

    const isAuthoring = useExplorerSelector(selectIsChartTypeAuthoring);
    const dispatch = useExplorerDispatch();
    const showChoose = () =>
        dispatch(explorerActions.setChartSidebarStep('choose'));
    const showConfigure = () =>
        dispatch(explorerActions.setChartSidebarStep('configure'));





    const changeRef = useRef<HTMLButtonElement>(null);
    const thumbnailRef = useRef<HTMLButtonElement>(null);
    const openedFromThumbnail = useRef(false);
    const previousStep = useRef(step);
    useEffect(() => {
        if (previousStep.current === step) return;
        previousStep.current = step;
        if (step === 'choose') {
            document.getElementById(CHART_GALLERY_SEARCH_ID)?.focus();
        } else {
            (
                (openedFromThumbnail.current
                    ? thumbnailRef.current
                    : changeRef.current) ??
                document.getElementById(CHART_GALLERY_SIDEBAR_TITLE_ID)
            )?.focus();
        }
    }, [step]);
    const handleClose = () => {
        showConfigure();
        onClose();
    };
    const projectUuid = useProjectUuid();
    const { visualizationConfig } = useVisualizationContext();
    const { getSelectedChartTypeItem } = useChartTypeOptions();
    const dataAppVizUuid = isDataAppVizVisualizationConfig(visualizationConfig)
        ? visualizationConfig.chartConfig.dataAppVizUuid
        : null;
    const { data: selectedProjectType } = useDataAppVisualization(
        projectUuid,
        dataAppVizUuid,
        null,
    );
    const canEditChartType = useCanEditDataAppChecker(projectUuid);
    const dataAppsEnabled =
        useServerFeatureFlag(FeatureFlags.EnableDataApps).data?.enabled ===
        true;
    const canEditSelectedType =
        dataAppsEnabled &&
        selectedProjectType !== undefined &&
        canEditChartType(selectedProjectType) &&
        !isOfficialChartType(selectedProjectType);

    const selectedItem = getSelectedChartTypeItem(
        chartType,
        selectedProjectType ?? null,
    );

    const selectedLabel =
        isAuthoring && !selectedProjectType
            ? 'New chart type'
            : selectedItem.label;
    const showEdit = !isAuthoring && canEditSelectedType;
    const closeButton = !isAuthoring && (
        <Tooltip label={shuziBiTranslate("lightdash:ui_close_visualization_config_d34bab53")} position="bottom">
            <ActionIcon
                variant="default"
                size="sm"
                aria-label={shuziBiTranslate("lightdash:ui_close_visualization_config_d34bab53")}
                onClick={handleClose}
            >
                <MantineIcon icon={IconLayoutSidebarRightCollapse} />
            </ActionIcon>
        </Tooltip>
    );

    return (
        <ChartGalleryContext.Provider value={true}>
            <Stack className={classes.root} gap={0}>
                {isAuthoring && (
                    <Group className={classes.header} wrap="nowrap">
                        <Group gap="xs" wrap="nowrap">
                            <MantineIcon icon={IconSettings} />
                            <Text
                                id={CHART_GALLERY_SIDEBAR_TITLE_ID}
                                fw={600}
                                tabIndex={-1}
                            >


 <ShuziBiText i18nKey="lightdash:ui_generated_options_f5da94ab" /> </Text>
                        </Group>
                    </Group>
                )}

                <Stack
                    className={classes.body}
                    gap="md"
                    pt={isAuthoring ? 'md' : 0}
                >
                    {step === 'choose' ? (
                        <>
                            <Group justify="space-between" wrap="nowrap">
                                <Group gap="xs" wrap="nowrap">
                                    <Tooltip label={shuziBiTranslate("lightdash:ui_back_to_configuration_9d343560")}>
                                        <ActionIcon
                                            size="sm"
                                            aria-label={shuziBiTranslate("lightdash:ui_back_to_configuration_9d343560")}
                                            onClick={showConfigure}
                                        >
                                            <MantineIcon
                                                icon={IconArrowLeft}
                                                size={14}
                                            />
                                        </ActionIcon>
                                    </Tooltip>
                                    <Text
                                        id={
                                            !isAuthoring
                                                ? CHART_GALLERY_SIDEBAR_TITLE_ID
                                                : undefined
                                        }
                                        fw={600}
                                        fz="sm"
                                        tabIndex={-1}
                                    > <ShuziBiText i18nKey="lightdash:ui_choose_chart_type_36f8f12f" /> </Text>
                                </Group>
                                {closeButton}
                            </Group>
                            <ExplorerChartTypeGallery
                                onConfigure={showConfigure}
                            />
                        </>
                    ) : (
                        <Stack className={classes.configure} gap="md">
                            <Group wrap="nowrap" gap="sm" align="center">
                                {isAuthoring ? (
                                    <ChartTypeThumbnail
                                        small
                                        icon={selectedItem.icon}
                                        rotatedIcon={selectedItem.rotatedIcon}
                                    />
                                ) : (
                                    <UnstyledButton
                                        ref={thumbnailRef}
                                        type="button"
                                        aria-label={shuziBiTranslate("lightdash:ui_choose_chart_type_36f8f12f")}
                                        className={classes.thumbnailButton}
                                        onClick={() => {
                                            openedFromThumbnail.current = true;
                                            showChoose();
                                        }}
                                    >
                                        <ChartTypeThumbnail
                                            small
                                            icon={selectedItem.icon}
                                            rotatedIcon={
                                                selectedItem.rotatedIcon
                                            }
                                        />
                                    </UnstyledButton>
                                )}
                                <Stack gap={2} flex={1} miw={0}>
                                    <Text
                                        id={
                                            !isAuthoring
                                                ? CHART_GALLERY_SIDEBAR_TITLE_ID
                                                : undefined
                                        }
                                        fw={600}
                                        fz="sm"
                                        truncate
                                        title={selectedLabel}
                                        tabIndex={-1}
                                    >
                                        {selectedLabel}
                                    </Text>
                                    {!isAuthoring && (
                                        <Group gap={6} wrap="nowrap">
                                            <Anchor
                                                ref={changeRef}
                                                component="button"
                                                type="button"
                                                aria-label={shuziBiTranslate("lightdash:ui_change_chart_type_323ac460")}
                                                data-chart-type-gallery-change
                                                className={classes.buttonAnchor}
                                                fz="xs"
                                                fw={500}
                                                onClick={() => {
                                                    openedFromThumbnail.current = false;
                                                    showChoose();
                                                }}
                                            > <ShuziBiText i18nKey="lightdash:native_filters_required_change" /> </Anchor>
                                            {showEdit && (
                                                <>
                                                    <Text
                                                        c="dimmed"
                                                        fz="xs"
                                                        aria-hidden
                                                    >
                                                        ·
                                                    </Text>
                                                    <Anchor
                                                        component="button"
                                                        type="button"
                                                        aria-label={shuziBiTranslate("lightdash:ui_edit_chart_type_d55d36c7")}
                                                        className={
                                                            classes.buttonAnchor
                                                        }
                                                        fz="xs"
                                                        fw={500}
                                                        onClick={() =>
                                                            dataAppVizUuid !==
                                                                null &&
                                                            dispatch(
                                                                explorerActions.startChartTypeAuthoring(
                                                                    {
                                                                        dataAppVizUuid,
                                                                    },
                                                                ),
                                                            )
                                                        }
                                                    > <ShuziBiText i18nKey="lightdash:ui_edit_21077124" /> </Anchor>
                                                </>
                                            )}
                                        </Group>
                                    )}
                                </Stack>
                                {closeButton}
                            </Group>

                            <VisualizationConfig chartType={chartType} />
                        </Stack>
                    )}
                </Stack>
            </Stack>
        </ChartGalleryContext.Provider>
    );
};

export default ExplorerChartSidebar;
