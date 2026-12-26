// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import {
    assertUnreachable,
    ChartType,
    DashboardTileTypes,
    getDefaultChartTileSize,
    hasUnusedDimensions,
    type CreateChartInDashboard,
    type CreateDashboardChartTile,
    type CreateSavedChartVersion,
    type DashboardChartTile,
    type DashboardTile,
    type DashboardVersionedFields,
    type SavedChart,
} from '@lightdash/common';
import {
    Button,
    Group,
    LoadingOverlay,
    Radio,
    Stack,
    Text,
    Textarea,
    TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconPlus } from '@tabler/icons-react';
import { zod4Resolver as zodResolver } from 'mantine-form-zod-resolver';
import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import { useNavigate } from 'react-router';
import { v4 as uuid4 } from 'uuid';
import { z } from 'zod';
import { useMergeSafe } from '../../../../features/mergeQuery/context/useMerge';
import { getChartQueryDimensions } from '../../../../features/mergeQuery/utils/getChartQueryDimensions';
import {
    appendNewTilesToBottom,
    useCreateMutation as useCreateDashboardMutation,
    useDashboardQuery,
    useUpdateDashboard,
    updateDashboardApi,
} from '../../../../hooks/dashboard/useDashboard';
import { useDashboards } from '../../../../hooks/dashboard/useDashboards';
import useDashboardStorage from '../../../../hooks/dashboard/useDashboardStorage';
import useToaster from '../../../../hooks/toaster/useToaster';
import { useOptionalProjectRoute } from '../../../../hooks/useProjectRoute';
import { useCreateMutation } from '../../../../hooks/useSavedQuery';
import { useSpaceManagement } from '../../../../hooks/useSpaceManagement';
import {
    useCreateMutation as useCreateSpaceMutation,
    useSpaceSummaries,
} from '../../../../hooks/useSpaces';
import useApp from '../../../../providers/App/useApp';
import Callout from '../../Callout';
import MantineIcon from '../../MantineIcon';
import classes from './ChartCreateModal.module.css';
import SaveToDashboardForm from './SaveToDashboardForm';
import SaveToSpaceForm from './SaveToSpaceForm';
import {
    DEFAULT_CHART_METADATA,
    ModalStep,
    SaveDestination,
    saveToDashboardSchema,
    saveToSpaceSchema,
    type ChartMetadata,
} from './types';

const saveToSpaceOrDashboardSchema = z
    .object({
        name: z.string().min(1, 'Name is required'),
        description: z.string().nullable(),
    })

    .merge(saveToDashboardSchema)

    .merge(saveToSpaceSchema);
const saveToSpaceOrDashboardResolver = zodResolver(
    saveToSpaceOrDashboardSchema,
);

type FormValues = z.infer<typeof saveToSpaceOrDashboardSchema>;

type Props = {
    projectUuid?: string;
    savedData: CreateSavedChartVersion;
    onConfirm: (savedData: SavedChart) => void;
    onClose: () => void;
    dashboardInfoFromSavedData?: {
        dashboardUuid: string | null;
        dashboardName: string | null;
    };





    originatingDashboard?: {
        dashboardUuid: string;
        dashboardName: string;
    } | null;
    defaultSpaceUuid?: string | undefined;
    forcedSpaceUuid?: string | undefined;
    chartMetadata?: ChartMetadata;
    redirectOnSuccess?: boolean;
    showViewChartAction?: boolean;

    colorPaletteUuid?: string | null;
};

export const SaveToSpaceOrDashboard: FC<Props> = ({
    projectUuid,
    savedData,
    colorPaletteUuid,
    defaultSpaceUuid,
    onConfirm,
    onClose,
    dashboardInfoFromSavedData = { dashboardUuid: null, dashboardName: null },
    originatingDashboard = null,
    forcedSpaceUuid,
    chartMetadata = DEFAULT_CHART_METADATA,
    redirectOnSuccess = true,
    showViewChartAction = true,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectRoute = useOptionalProjectRoute();
    const projectUrlIdentifier =
        projectRoute?.projectUrlIdentifier ?? projectUuid;
    const { user } = useApp();
    const navigate = useNavigate();
    const { showToastSuccess } = useToaster();

    const { mutateAsync: createChart, isLoading: isSavingChart } =
        useCreateMutation({ redirectOnSuccess, showViewChartAction });

    const {
        clearIsEditingDashboardChart,
        getUnsavedDashboardTiles,
        setUnsavedDashboardTiles,
        getDashboardActiveTabUuid,
        setDashboardChartInfo,
    } = useDashboardStorage();

    const [saveDestination, setSaveDestination] = useState<SaveDestination>(
        SaveDestination.Space,
    );
    const [currentStep, setCurrentStep] = useState<ModalStep>(
        ModalStep.InitialInfo,
    );
    const [isCreatingNewDashboard, setIsCreatingNewDashboard] = useState(false);
    const [isCreatingNewSpaceForDashboard, setIsCreatingNewSpaceForDashboard] =
        useState(false);

    const spaceManagement = useSpaceManagement({
        projectUuid,
        defaultSpaceUuid,
    });

    const {
        selectedSpaceUuid,
        isCreatingNewSpace,
        openCreateSpaceForm,
        handleCreateNewSpace,
    } = spaceManagement;

    const form = useForm<FormValues>({
        validate: saveToSpaceOrDashboardResolver,
    });




    const mergeResults = useMergeSafe()?.mergeResults ?? null;
    const showUnusedDimensionsWarning = useMemo(() => {
        const pivotDimensions = savedData.pivotConfig?.columns ?? [];
        const queryDimensions = getChartQueryDimensions(
            savedData.metricQuery,
            mergeResults,
        );
        return hasUnusedDimensions({
            chartType: savedData.chartConfig?.type,
            chartConfig: savedData.chartConfig?.config,
            pivotDimensions,
            queryDimensions,
        });
    }, [savedData, mergeResults]);

    const {
        data: dashboards,
        isLoading: isLoadingDashboards,
        isSuccess: isDashboardsSuccess,
    } = useDashboards(
        projectUuid,
        {
            enabled: !forcedSpaceUuid,
            staleTime: 0,
        },
        !forcedSpaceUuid,
    );

    const {
        data: spaces,
        isLoading: isLoadingSpaces,
        isSuccess: isSpacesSuccess,
    } = useSpaceSummaries(projectUuid, true, {
        select: (data) =>
            data.filter((space) =>

                user.data?.ability.can(
                    'create',
                    subject('SavedChart', {
                        ...space,
                        access: space.userAccess ? [space.userAccess] : [],
                    }),
                ),
            ),
        enabled: !forcedSpaceUuid,
        staleTime: 0,
    });

    const { initialize, setFieldValue, setFieldError, clearFieldError } = form;

    useEffect(
        function initializeForm() {
            if (
                !forcedSpaceUuid &&
                (!isSpacesSuccess || !isDashboardsSuccess)
            ) {
                return;
            }
            if (form.initialized) return;

            const initialValues: FormValues = {
                ...chartMetadata,
                newSpaceName: null,
                dashboardUuid: dashboardInfoFromSavedData.dashboardUuid,
                spaceUuid: forcedSpaceUuid ?? null,
                newDashboardName: null,
                newDashboardDescription: null,
            };

            initialize(initialValues);
        },
        [
            form.initialized,
            initialize,
            dashboardInfoFromSavedData.dashboardUuid,
            isDashboardsSuccess,
            isSpacesSuccess,
            chartMetadata,
            forcedSpaceUuid,
        ],
    );



    const setPreselectedSpace = useCallback(() => {
        if (form.values.spaceUuid === null) {
            const isValidDefaultSpaceUuid = spaces?.some(
                (space) => space.uuid === defaultSpaceUuid,
            );

            const initialSpaceUuid = isValidDefaultSpaceUuid
                ? defaultSpaceUuid
                : spaces?.find((space) => !space.parentSpaceUuid)?.uuid;

            if (initialSpaceUuid) {
                spaceManagement.setSelectedSpaceUuid(initialSpaceUuid);

                setFieldValue('spaceUuid', initialSpaceUuid);
            }
        }
    }, [
        setFieldValue,
        spaces,
        defaultSpaceUuid,
        spaceManagement,
        form.values.spaceUuid,
    ]);

    const { mutateAsync: updateDashboard } = useUpdateDashboard(
        form.values.dashboardUuid ?? undefined,
        projectUuid,
    );
    const { mutateAsync: createDashboard, isLoading: isCreatingDashboard } =
        useCreateDashboardMutation(projectUuid);
    const { mutateAsync: createSpace, isLoading: isCreatingSpace } =
        useCreateSpaceMutation(projectUuid);
    const {
        data: selectedDashboard,
        isLoading: isLoadingSelectedDashboard,
        isError: isSelectedDashboardError,
        error: selectedDashboardError,
    } = useDashboardQuery({
        uuidOrSlug: form.values.dashboardUuid ?? undefined,
        projectUuid,
    });

    const { data: originatingDashboardData } = useDashboardQuery({
        uuidOrSlug: originatingDashboard?.dashboardUuid ?? undefined,
        projectUuid,
    });


    useEffect(() => {
        if (selectedDashboardError) {
            setFieldError(
                'dashboardUuid',
                `Failed to load dashboard. ${selectedDashboardError.error.message}`,
            );
        } else {
            clearFieldError('dashboardUuid');
        }
    }, [selectedDashboardError, setFieldError, clearFieldError]);

    const isFormReadyToSave = useMemo(() => {


        if (forcedSpaceUuid) {
            return !!form.values.name;
        }
        if (saveDestination === SaveDestination.OriginatingDashboard) {
            return !!form.values.name && !!originatingDashboard;
        }
        if (currentStep === ModalStep.SelectDestination) {
            if (saveDestination === SaveDestination.Space) {
                return (
                    form.values.newSpaceName ||
                    (form.values.spaceUuid !== null &&
                        form.values.spaceUuid !== undefined)
                );
            }
            if (saveDestination === SaveDestination.Dashboard) {
                if (isCreatingNewDashboard) {
                    if (!form.values.newDashboardName) {
                        return false;
                    }
                    return isCreatingNewSpaceForDashboard
                        ? !!form.values.newSpaceName
                        : !!form.values.spaceUuid;
                }
                return (
                    form.values.dashboardUuid &&
                    selectedDashboard &&
                    !isLoadingSelectedDashboard &&
                    !isSelectedDashboardError
                );
            }
        }
        return false;
    }, [
        currentStep,
        form.values,
        saveDestination,
        selectedDashboard,
        isLoadingSelectedDashboard,
        isSelectedDashboardError,
        originatingDashboard,
        isCreatingNewDashboard,
        isCreatingNewSpaceForDashboard,
        forcedSpaceUuid,
    ]);

    const handleOnSubmit = useCallback(
        async (values: FormValues) => {
            if (!isFormReadyToSave) {
                return;
            }

            let savedQuery: SavedChart | undefined;
            if (forcedSpaceUuid) {
                savedQuery = await createChart({
                    ...savedData,
                    name: values.name,
                    description: values.description ?? undefined,
                    colorPaletteUuid,
                    spaceUuid: forcedSpaceUuid,
                    dashboardUuid: undefined,
                });
            }







            if (
                !savedQuery &&
                saveDestination === SaveDestination.OriginatingDashboard &&
                originatingDashboard &&
                projectUuid
            ) {
                const newChartInDashboard: CreateChartInDashboard = {
                    ...savedData,
                    name: values.name,
                    description: values.description ?? undefined,
                    colorPaletteUuid,
                    dashboardUuid: originatingDashboard.dashboardUuid,
                };
                savedQuery = await createChart(newChartInDashboard);
                const activeTabUuid = getDashboardActiveTabUuid(
                    originatingDashboard.dashboardUuid,
                );
                const newTile: CreateDashboardChartTile = {
                    uuid: uuid4(),
                    type: DashboardTileTypes.SAVED_CHART,
                    tabUuid: activeTabUuid ?? undefined,
                    properties: {
                        belongsToDashboard: true,
                        savedChartUuid: savedQuery.uuid,
                        chartName: values.name,
                    },
                    ...getDefaultChartTileSize(savedData.chartConfig?.type),
                };
                const unsavedTiles = getUnsavedDashboardTiles(
                    originatingDashboard.dashboardUuid,
                );
                const existingTiles =
                    unsavedTiles?.length > 0
                        ? unsavedTiles
                        : originatingDashboardData?.tiles;
                setUnsavedDashboardTiles(
                    originatingDashboard.dashboardUuid,
                    appendNewTilesToBottom<
                        DashboardTile | CreateDashboardChartTile
                    >(existingTiles ?? [], [newTile]),
                );
                void navigate(
                    activeTabUuid
                        ? `/projects/${projectUrlIdentifier}/dashboards/${originatingDashboardData?.slug ?? originatingDashboard.dashboardUuid}/edit/tabs/${activeTabUuid}`
                        : `/projects/${projectUrlIdentifier}/dashboards/${originatingDashboardData?.slug ?? originatingDashboard.dashboardUuid}/edit`,
                );
                showToastSuccess({
                    title: shuziBiTranslate("lightdash:template_f1559fd0cfd3", {v0: String(values.name), v1: String(originatingDashboard.dashboardName)}),
                });
            }






            if (saveDestination === SaveDestination.Dashboard) {
                let destinationDashboard = selectedDashboard;

                if (isCreatingNewDashboard) {
                    let newDashboardSpaceUuid = values.spaceUuid;
                    if (isCreatingNewSpaceForDashboard && values.newSpaceName) {
                        const newSpace = await createSpace({
                            name: values.newSpaceName,
                            inheritParentPermissions: true,
                            access: [],
                        });
                        newDashboardSpaceUuid = newSpace.uuid;
                    }

                    if (!newDashboardSpaceUuid || !values.newDashboardName) {
                        throw new Error(
                            'A name and space are required to create a new dashboard.',
                        );
                    }

                    destinationDashboard = await createDashboard({
                        name: values.newDashboardName,
                        description: values.newDashboardDescription ?? '',
                        spaceUuid: newDashboardSpaceUuid,
                        tiles: [],
                        tabs: [],
                    });
                }

                if (!destinationDashboard) {
                    throw new Error(
                        'Dashboard not found or failed to load. Please try selecting a different dashboard.',
                    );
                }

                savedQuery = await createChart({
                    ...savedData,
                    name: values.name,
                    description: values.description ?? undefined,
                    colorPaletteUuid,
                    dashboardUuid: destinationDashboard.uuid,
                });
                const firstTab = destinationDashboard.tabs?.[0];
                const newTile: DashboardChartTile = {
                    uuid: uuid4(),
                    type: DashboardTileTypes.SAVED_CHART,
                    tabUuid: firstTab?.uuid,
                    properties: {
                        belongsToDashboard: true,
                        savedChartUuid: savedQuery.uuid,
                        chartName: values.name,

                        hideTitle:
                            savedData.chartConfig?.type === ChartType.BIG_NUMBER
                                ? true
                                : undefined,
                    },
                    ...getDefaultChartTileSize(savedData.chartConfig?.type),
                };
                const updateFields: DashboardVersionedFields = {
                    filters: destinationDashboard.filters,
                    tiles: appendNewTilesToBottom(destinationDashboard.tiles, [
                        newTile,
                    ]),
                    tabs: destinationDashboard.tabs,
                };
                if (isCreatingNewDashboard && projectUuid) {
                    await updateDashboardApi(
                        destinationDashboard.uuid,
                        updateFields,
                        projectUuid,
                    );
                } else {
                    await updateDashboard(updateFields);
                }




                setDashboardChartInfo({
                    name: destinationDashboard.name,
                    dashboardUuid: destinationDashboard.uuid,
                });
            }





            if (!savedQuery && saveDestination === SaveDestination.Space) {
                let newSpace = values.newSpaceName
                    ? await handleCreateNewSpace({
                          inheritParentPermissions: false,
                      })
                    : undefined;

                const spaceUuid =
                    newSpace?.uuid ?? values.spaceUuid ?? undefined;

                savedQuery = await createChart({
                    ...savedData,
                    name: values.name,
                    description: values.description ?? undefined,
                    colorPaletteUuid,
                    spaceUuid,
                    dashboardUuid: undefined,
                });
            }

            if (savedQuery) {


                if (saveDestination === SaveDestination.Space) {
                    clearIsEditingDashboardChart();
                }


                onConfirm(savedQuery);
                return savedQuery;
            }
        },
        [
            isFormReadyToSave,
            saveDestination,
            selectedDashboard,
            createChart,
            savedData,
            colorPaletteUuid,
            updateDashboard,
            handleCreateNewSpace,
            onConfirm,
            clearIsEditingDashboardChart,
            setDashboardChartInfo,
            originatingDashboard,
            originatingDashboardData,
            projectUuid,
            projectUrlIdentifier,
            navigate,
            showToastSuccess,
            getUnsavedDashboardTiles,
            setUnsavedDashboardTiles,
            getDashboardActiveTabUuid,
            isCreatingNewDashboard,
            isCreatingNewSpaceForDashboard,
            createDashboard,
            createSpace,
            forcedSpaceUuid,
        , shuziBiLocale],
    );

    const isLoading =
        !form.initialized ||
        (!forcedSpaceUuid && (isLoadingDashboards || isLoadingSpaces)) ||
        isSavingChart ||
        spaceManagement.createSpaceMutation.isLoading ||
        isCreatingDashboard ||
        isCreatingSpace;

    const handleBack = () => {
        setCurrentStep(ModalStep.InitialInfo);
    };

    const handleNextStep = () => {
        setCurrentStep(ModalStep.SelectDestination);
        if (saveDestination === SaveDestination.Space) {
            setPreselectedSpace();
        }
    };

    const skipDestinationStep =
        !!forcedSpaceUuid ||
        saveDestination === SaveDestination.OriginatingDashboard;


    const shouldShowNewSpaceButton =
        currentStep === ModalStep.SelectDestination &&
        saveDestination === SaveDestination.Space &&
        !isCreatingNewSpace;


    const selectedSpaceName = useMemo(() => {
        if (!selectedSpaceUuid) return undefined;
        return spaces?.find((space) => space.uuid === selectedSpaceUuid)?.name;
    }, [selectedSpaceUuid, spaces]);

    return (
        <form
            onSubmit={(e) => {
                if (
                    currentStep === ModalStep.InitialInfo &&
                    !skipDestinationStep
                ) {
                    e.preventDefault();
                    return;
                }
                form.onSubmit((values) => handleOnSubmit(values))(e);
            }}
        >
            <LoadingOverlay visible={isLoading} />

            <Stack gap="xs" p="md">
                {currentStep === ModalStep.InitialInfo && (
                    <>
                        <TextInput
                            label={shuziBiTranslate("lightdash:ui_chart_name_381f5787")}
                            placeholder={shuziBiTranslate("lightdash:ui_eg_how_many_weekly_active_users_do_we_have_a7c511d9")}
                            required
                            {...form.getInputProps('name')}
                            value={form.values.name ?? ''}
                            data-testid="ChartCreateModal/NameInput"
                        />
                        <Textarea
                            label={shuziBiTranslate("lightdash:ui_chart_description_19ba08c6")}
                            placeholder={shuziBiTranslate("lightdash:ui_a_few_words_to_give_your_team_some_context_eff74e43")}
                            autosize
                            maxRows={3}
                            {...form.getInputProps('description')}
                            value={form.values.description ?? ''}
                        />

                        {!forcedSpaceUuid && (
                            <Stack gap="sm" mt="sm">
                                <Text fw={500}><ShuziBiText i18nKey="lightdash:ui_save_to_9880642e" /></Text>

                                <Radio.Group
                                    value={saveDestination}
                                    onChange={(value) =>
                                        setSaveDestination(
                                            value as SaveDestination,
                                        )
                                    }
                                >
                                    <Stack gap="xs">
                                        <Radio
                                            value={SaveDestination.Space}
                                            label={shuziBiTranslate("lightdash:ui_space_e8b3ee3e")}

                                            data-tour-anchor="chart-save-to-space"
                                            data-tour-hint="Choose to save it in a space"
                                            disabled={
                                                !spaces || isLoadingSpaces
                                            }
                                        />
                                        {originatingDashboard && (
                                            <Radio
                                                value={
                                                    SaveDestination.OriginatingDashboard
                                                }
                                                label={shuziBiTranslate("lightdash:template_c504939cd3bd", {v0: String(originatingDashboard.dashboardName)})}
                                            />
                                        )}
                                        <Radio
                                            value={SaveDestination.Dashboard}
                                            label={
                                                originatingDashboard
                                                    ? 'Different dashboard'
                                                    : shuziBiTranslate("lightdash:ui_dashboard_de657d5b")
                                            }
                                        />
                                    </Stack>
                                </Radio.Group>
                            </Stack>
                        )}

                        {showUnusedDimensionsWarning && (
                            <Callout
                                variant="warning"
                                title={shuziBiTranslate("lightdash:ui_chart_configuration_warning_b1556e86")}
                            > <ShuziBiText i18nKey="lightdash:ui_this_chart_has_dimensions_in_the_query_that_are_not_used_in_the_chart_configuration_x_axis_y_axis_or_group_by_this_may_cause_incorrect_results_ab13d379" /> </Callout>
                        )}
                    </>
                )}

                {currentStep === ModalStep.SelectDestination && (
                    <>
                        {saveDestination === SaveDestination.Space ? (
                            <SaveToSpaceForm
                                form={form}
                                isLoading={isLoadingSpaces}
                                spaces={spaces}
                                projectUuid={projectUuid}
                                spaceManagement={spaceManagement}
                                selectedSpaceName={selectedSpaceName}
                            />
                        ) : saveDestination === SaveDestination.Dashboard ? (
                            <SaveToDashboardForm
                                form={form}
                                isLoading={
                                    isLoadingDashboards || isLoadingSpaces
                                }
                                spaces={spaces}
                                dashboards={dashboards}
                                isCreatingNewDashboard={isCreatingNewDashboard}
                                onStartCreatingNewDashboard={() => {
                                    setIsCreatingNewDashboard(true);
                                    if (
                                        spaces &&
                                        spaces.length > 0 &&
                                        !form.values.spaceUuid
                                    ) {
                                        const initialSpaceUuid =
                                            (defaultSpaceUuid &&
                                                spaces.some(
                                                    (s) =>
                                                        s.uuid ===
                                                        defaultSpaceUuid,
                                                ) &&
                                                defaultSpaceUuid) ||
                                            spaces.find(
                                                (s) => !s.parentSpaceUuid,
                                            )?.uuid ||
                                            spaces[0]?.uuid ||
                                            null;
                                        form.setFieldValue(
                                            'spaceUuid',
                                            initialSpaceUuid,
                                        );
                                    }
                                    if (!spaces || spaces.length === 0) {
                                        setIsCreatingNewSpaceForDashboard(true);
                                    }
                                }}
                                onCancelCreatingNewDashboard={() => {
                                    setIsCreatingNewDashboard(false);
                                    setIsCreatingNewSpaceForDashboard(false);
                                    form.setFieldValue(
                                        'newDashboardName',
                                        null,
                                    );
                                    form.setFieldValue(
                                        'newDashboardDescription',
                                        null,
                                    );
                                    form.setFieldValue('newSpaceName', null);
                                }}
                                isCreatingNewSpaceForDashboard={
                                    isCreatingNewSpaceForDashboard
                                }
                                onStartCreatingNewSpaceForDashboard={() =>
                                    setIsCreatingNewSpaceForDashboard(true)
                                }
                                onCancelCreatingNewSpaceForDashboard={() => {
                                    setIsCreatingNewSpaceForDashboard(false);
                                    form.setFieldValue('newSpaceName', null);
                                }}
                            />
                        ) : saveDestination ===
                          SaveDestination.OriginatingDashboard ? null : (
                            assertUnreachable(
                                saveDestination,
                                `Unknown save destination ${saveDestination}`,
                            )
                        )}
                    </>
                )}
            </Stack>

            <Group
                justify={
                    shouldShowNewSpaceButton ? 'space-between' : 'flex-end'
                }
                className={classes.footer}
            >
                {shouldShowNewSpaceButton && (
                    <Button
                        variant="subtle"
                        size="xs"
                        leftSection={<MantineIcon icon={IconPlus} />}
                        onClick={openCreateSpaceForm}
                    > <ShuziBiText i18nKey="lightdash:ui_new_space_68a09054" /> </Button>
                )}

                <Group gap="sm">
                    {currentStep === ModalStep.InitialInfo ? (
                        <>
                            <Button onClick={onClose} variant="default"> <ShuziBiText i18nKey="lightdash:native_filters_actions_cancel" /> </Button>
                            {skipDestinationStep ? (
                                <Button
                                    type="submit"
                                    loading={isSavingChart}
                                    disabled={!isFormReadyToSave}
                                > <ShuziBiText i18nKey="lightdash:ui_save_f55495e0" /> </Button>
                            ) : (
                                <Button
                                    onClick={(
                                        e: React.MouseEvent<HTMLButtonElement>,
                                    ) => {
                                        e.preventDefault();
                                        handleNextStep();
                                    }}
                                    disabled={!form.values.name}
                                    type="button"
                                    data-tour-anchor="chart-save-next"
                                    data-tour-hint="Click Next to accept the suggested name"
                                > <ShuziBiText i18nKey="lightdash:ui_next_a41dbf02" /> </Button>
                            )}
                        </>
                    ) : (
                        <>
                            <Button onClick={handleBack} variant="default"> <ShuziBiText i18nKey="lightdash:ui_back_cdfc6e09" /> </Button>
                            <Button
                                data-tour-anchor="chart-save-submit"
                                data-tour-hint="Save the chart"
                                type="submit"
                                loading={
                                    isSavingChart ||
                                    spaceManagement.createSpaceMutation
                                        .isLoading ||
                                    isCreatingDashboard ||
                                    isCreatingSpace ||
                                    (!!form.values.dashboardUuid &&
                                        !isCreatingNewDashboard &&
                                        isLoadingSelectedDashboard)
                                }
                                disabled={!isFormReadyToSave}
                            > <ShuziBiText i18nKey="lightdash:ui_save_f55495e0" /> </Button>
                        </>
                    )}
                </Group>
            </Group>
        </form>
    );
};
