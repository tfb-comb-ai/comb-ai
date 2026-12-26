// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    ChartType,
    deriveDataAppVizPivotConfig,
    diffDataAppVizSchema,
    FeatureFlags,
    getAppDisplayName,
    getEffectiveOptionValues,
    getItemId,
    pruneDataAppVizOptionValues,
    type ItemsMap,
} from '@lightdash/common';
import { Anchor, Box, Stack, Text } from '@mantine/core';
import { memo, useMemo, type FC } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useCanCreateDataApp } from '../../../features/apps/hooks/useCanCreateDataApp';
import { useCanEditDataApp } from '../../../features/apps/hooks/useCanEditDataApp';
import { useDataAppVisualization } from '../../../features/chartTypes/hooks/useDataAppVisualization';
import { useDataAppVizRenderMetadata } from '../../../features/chartTypes/hooks/useDataAppVizRender';
import { reconcileDataAppVizFieldMapping } from '../../../features/chartTypes/utils/autoMapDataAppVizFields';
import { chartTypeBuilderPath } from '../../../features/chartTypes/utils/chartTypeBuilderPath';
import { getDataAppVizFieldItems } from '../../../features/chartTypes/utils/getDataAppVizFieldItems';
import {
    explorerActions,
    selectChartTypeAuthoring,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { type SelectedDataAppViz } from '../../../hooks/useDataAppVizVisualizationConfig';
import { useOptionalProjectRoute } from '../../../hooks/useProjectRoute';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import Callout from '../../common/Callout';
import { useIsInsideChartGallery } from '../../common/ChartGallery/ChartGalleryContext';
import { isDataAppVizVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { ColorPaletteSection } from '../common/ColorPaletteSection';
import { useAddFieldsToQuery } from '../common/useAddFieldsToQuery';
import { type CustomChartTypeOption } from '../CustomChartType/customChartTypeOption';
import CustomChartTypeSection from '../CustomChartType/CustomChartTypeSection';
import { useSelectProjectChartType } from '../CustomChartType/useSelectProjectChartType';
import classes from './DataAppVizConfigTabs.module.css';
import DataAppVizInputGuidance from './DataAppVizInputGuidance';
import DataAppVizOptionTabs from './DataAppVizOptionTabs';
import DataAppVizSettings from './DataAppVizSettings';
import DataAppVizUpgradeNotice from './DataAppVizUpgradeNotice';


const NO_COLUMNS: ItemsMap = {};


const LATEST_RENDER_TARGET = {
    isEmbedded: false,
    savedChartUuid: undefined,
};

export const ConfigTabs: FC = memo(() => {
    const projectUuid = useProjectUuid();
    const projectRoute = useOptionalProjectRoute();
    const projectUrlIdentifier =
        projectRoute?.projectUrlIdentifier ?? projectUuid;
    const location = useLocation();
    const navigate = useNavigate();
    const {
        visualizationConfig,
        itemsMap,
        colorPalette: resolvedColorPalette,
        setChartType,
        setPivotDimensions,
    } = useVisualizationContext();
    const { addableItems, isFieldPending } = useAddFieldsToQuery();
    const selectProjectChartType = useSelectProjectChartType();
    const dispatch = useExplorerDispatch();



    const effectiveItemsMap = useMemo<ItemsMap>(() => {
        const pendingEntries = addableItems.flatMap((item) => {
            const id = getItemId(item);
            return isFieldPending(id) ? [[id, item] as const] : [];
        });
        if (pendingEntries.length === 0) return itemsMap ?? NO_COLUMNS;
        return { ...itemsMap, ...Object.fromEntries(pendingEntries) };
    }, [itemsMap, addableItems, isFieldPending]);
    const authoring = useExplorerSelector(selectChartTypeAuthoring);
    const isAuthoring = authoring !== null;

    const isDataAppViz = isDataAppVizVisualizationConfig(visualizationConfig);
    const dataAppVizUuid = isDataAppViz
        ? visualizationConfig.chartConfig.dataAppVizUuid
        : null;
    const selectedVersion = isDataAppViz
        ? (visualizationConfig.chartConfig.validConfig?.dataAppVizVersion ??
          null)
        : null;

    const isAuthoringSelectedType =
        authoring !== null &&
        dataAppVizUuid !== null &&
        authoring.dataAppVizUuid === dataAppVizUuid;



    const schemaVersion = isAuthoringSelectedType
        ? authoring.viewedVersion
        : selectedVersion;
    const { data: dataAppViz, error: dataAppVizError } =
        useDataAppVisualization(projectUuid, dataAppVizUuid, schemaVersion);


    const selectedTypeRemoved = dataAppVizError?.error.statusCode === 404;


    const { data: latestRenderMetadata } = useDataAppVizRenderMetadata(
        projectUuid,
        selectedVersion !== null && !isAuthoringSelectedType
            ? dataAppVizUuid
            : null,
        LATEST_RENDER_TARGET,
    );
    const upgradeTarget =
        selectedVersion !== null &&
        !isAuthoringSelectedType &&
        latestRenderMetadata?.state === 'ready' &&
        latestRenderMetadata.version > selectedVersion
            ? latestRenderMetadata
            : null;
    const upgradeChanges = useMemo(
        () =>
            upgradeTarget && dataAppViz?.schema
                ? diffDataAppVizSchema(dataAppViz.schema, upgradeTarget.schema)
                : null,
        [upgradeTarget, dataAppViz],
    );

    const configOptions = useMemo(
        () => dataAppViz?.schema?.configOptions ?? [],
        [dataAppViz],
    );
    const colorPalette = dataAppViz?.schema?.colorPalette ?? null;
    const optionContractKey = useMemo(
        () => JSON.stringify({ configOptions, colorPalette }),
        [configOptions, colorPalette],
    );

    const canCreateApp = useCanCreateDataApp(projectUuid);


    const isInsideChartGallery = useIsInsideChartGallery();


    const dataAppsEnabled =
        useServerFeatureFlag(FeatureFlags.EnableDataApps).data?.enabled ===
        true;
    const canEditSelectedType = useCanEditDataApp(projectUuid, {
        spaceUuid: dataAppViz?.spaceUuid ?? null,
        createdByUserUuid: dataAppViz?.createdByUserUuid ?? null,
    });



    const { dimensions, metrics } = useMemo(
        () => getDataAppVizFieldItems(effectiveItemsMap),
        [effectiveItemsMap],
    );
    const hasColumns = dimensions.length > 0 || metrics.length > 0;

    if (!isDataAppViz) return null;

    const {
        validConfig: selected,
        clearDataAppViz,
        setField,
        setOption,
        upgradeDataAppVizVersion,
    } = visualizationConfig.chartConfig;
    const fields = dataAppViz?.schema?.fields ?? [];

    const selectedOption: CustomChartTypeOption | null =
        selected !== null
            ? { kind: 'projectType', dataAppVizUuid: selected.dataAppVizUuid }
            : null;

    const selectedTypeTabs = (selectedViz: SelectedDataAppViz) => {
        const effectiveValues = getEffectiveOptionValues(
            configOptions,
            selectedViz.optionValues,
        );


        const effectiveBindings = reconcileDataAppVizFieldMapping(
            fields,
            effectiveItemsMap,
            selectedViz.fieldMapping,
        );

        const handleFieldChange = (
            fieldName: string,
            fieldId: string | string[] | null,
        ) => {
            const nextFieldMapping = { ...effectiveBindings };
            if (Array.isArray(fieldId)) {
                nextFieldMapping[fieldName] = fieldId;
            } else if (fieldId !== null) {
                nextFieldMapping[fieldName] = fieldId;
            } else {
                delete nextFieldMapping[fieldName];
            }

            setField(fieldName, fieldId);
            setPivotDimensions(
                deriveDataAppVizPivotConfig(fields, nextFieldMapping)?.columns,
            );
        };

        const handleUpgrade = () => {
            if (!upgradeTarget) return;
            const nextBindings = reconcileDataAppVizFieldMapping(
                upgradeTarget.schema.fields,
                effectiveItemsMap,
                selectedViz.fieldMapping,
            );
            upgradeDataAppVizVersion(
                upgradeTarget.version,
                nextBindings,
                pruneDataAppVizOptionValues(
                    upgradeTarget.schema.configOptions,
                    selectedViz.optionValues,
                ),
            );
            setPivotDimensions(
                deriveDataAppVizPivotConfig(
                    upgradeTarget.schema.fields,
                    nextBindings,
                )?.columns,
            );
        };

        const settings = (
            <Stack>
                <DataAppVizSettings
                    itemsMap={effectiveItemsMap}
                    fields={fields}
                    fieldMapping={effectiveBindings}
                    onFieldChange={handleFieldChange}
                />
                <DataAppVizInputGuidance
                    guidance={dataAppViz?.schema?.inputGuidance}
                />
                {dataAppViz && !isInsideChartGallery && (
                    <Box className={classes.typeCard}>
                        <Text fz="xs" fw={500}>
                            {getAppDisplayName(
                                dataAppViz.name,
                                dataAppViz.dataAppVizUuid,
                            )}
                        </Text>
                        <Text fz="xs" c="dimmed" lh={1.5}>
                            {dataAppViz.description || 'No description'}
                        </Text>
                        {canEditSelectedType && !isInsideChartGallery && (
                            <Anchor
                                component={Link}
                                to={{
                                    pathname: chartTypeBuilderPath(
                                        projectUrlIdentifier ?? '',
                                        dataAppViz.slug,
                                    ),
                                    search: location.search,
                                }}
                                fz="xs"
                                fw={500}
                                mt={4}
                                display="inline-block"
                            > <ShuziBiText i18nKey="lightdash:ui_edit_51e9f151" /> </Anchor>
                        )}
                    </Box>
                )}
            </Stack>
        );

        return (
            <>
                {upgradeChanges && dataAppViz && (
                    <DataAppVizUpgradeNotice
                        typeName={getAppDisplayName(
                            dataAppViz.name,
                            dataAppViz.dataAppVizUuid,
                        )}
                        changes={upgradeChanges}
                        onUpgrade={handleUpgrade}
                    />
                )}
                <DataAppVizOptionTabs


                    key={`${selectedViz.dataAppVizUuid}:${optionContractKey}`}
                    generalContent={settings}
                    configOptions={configOptions}
                    values={effectiveValues}
                    onChange={(name, value) =>
                        setOption(selectedViz.dataAppVizUuid, name, value)
                    }
                    colorPalette={colorPalette}
                    resolvedColorPalette={resolvedColorPalette}
                    paletteControl={<ColorPaletteSection size="xs" />}
                />
            </>
        );
    };

    return (
        <Box className={classes.panel}>
            <Stack>
                {!isInsideChartGallery && (
                    <CustomChartTypeSection
                        projectUuid={projectUuid ?? ''}
                        selected={selectedOption}
                        selectedDataAppViz={dataAppViz ?? null}
                        hasColumns={hasColumns}
                        onSelectVega={() => setChartType(ChartType.CUSTOM)}
                        onSelectProjectType={(picked) =>
                            selectProjectChartType(picked, effectiveItemsMap)
                        }
                        onClear={() => {
                            clearDataAppViz();
                            setPivotDimensions(undefined);
                        }}
                        onCreateNew={
                            canCreateApp && dataAppsEnabled
                                ? () =>
                                      void navigate({
                                          pathname: chartTypeBuilderPath(
                                              projectUrlIdentifier ?? '',
                                          ),
                                          search: location.search,
                                      })
                                : null
                        }
                        onBrowseGallery={() =>
                            void navigate(
                                `/projects/${projectUrlIdentifier}/chart-types`,
                            )
                        }
                    />
                )}


                {selected !== null ? (
                    selectedTypeRemoved ? (
                        <Callout variant="warning" hideIcon p="xs">
                            <Text fz="xs"> <ShuziBiText i18nKey="lightdash:ui_this_chart_type_has_been_removed_pick_another_chart_type_above_f99f1c7f" /> </Text>
                        </Callout>
                    ) : (
                        selectedTypeTabs(selected)
                    )
                ) : isAuthoring ? (
                    <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_describe_the_chart_type_you_need_its_bindings_and_options_appear_here_once_the_first_version_is_ready_be4e778c" /> </Text>
                ) : (
                    <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_pick_a_chart_type_above_8b52d096" /> {canCreateApp && dataAppsEnabled ? (
                            <> <ShuziBiText i18nKey="lightdash:ui_or_create_a_new_one_in_the_42f250b9" />{' '}
                                {isInsideChartGallery && dataAppsEnabled ? (
                                    <Anchor
                                        component="button"
                                        type="button"
                                        size="xs"
                                        onClick={() =>
                                            dispatch(
                                                explorerActions.startChartTypeAuthoring(
                                                    { dataAppVizUuid: null },
                                                ),
                                            )
                                        }
                                    > <ShuziBiText i18nKey="lightdash:ui_builder_d627af49" /> </Anchor>
                                ) : (
                                    <Anchor
                                        component={Link}
                                        to={{
                                            pathname: chartTypeBuilderPath(
                                                projectUrlIdentifier ?? '',
                                            ),
                                            search: location.search,
                                        }}
                                        size="xs"
                                    > <ShuziBiText i18nKey="lightdash:ui_builder_d627af49" /> </Anchor>
                                )}
                            </>
                        ) : null}
                        .
                    </Text>
                )}
            </Stack>
        </Box>
    );
});
