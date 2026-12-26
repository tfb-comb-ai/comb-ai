// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DashboardTileTypes,
    getDefaultChartTileSize,
    type CreateChartInDashboard,
    type CreateDashboardChartTile,
    type CreateSavedChartVersion,
    type DashboardTile,
} from '@lightdash/common';
import { Button, Group, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { zod4Resolver as zodResolver } from 'mantine-form-zod-resolver';
import { useCallback, useEffect, useState, type FC } from 'react';
import { useNavigate } from 'react-router';
import { v4 as uuid4 } from 'uuid';
import { z } from 'zod';
import {
    appendNewTilesToBottom,
    useDashboardQuery,
} from '../../../../hooks/dashboard/useDashboard';
import useDashboardStorage from '../../../../hooks/dashboard/useDashboardStorage';
import useToaster from '../../../../hooks/toaster/useToaster';
import { useOptionalProjectRoute } from '../../../../hooks/useProjectRoute';
import { useCreateMutation } from '../../../../hooks/useSavedQuery';
import {
    useIsModalHosted,
    useModalHostedChartSaved,
} from '../../../../providers/Explorer/useIsModalHosted';
import classes from './ChartCreateModal.module.css';
import { DEFAULT_CHART_METADATA, type ChartMetadata } from './types';

type Props = {
    dashboardName: string | null;
    dashboardUuid: string | null;
    savedData: CreateSavedChartVersion;
    projectUuid?: string;
    onClose: () => void;
    defaults?: ChartMetadata;

    colorPaletteUuid?: string | null;
};

type SaveToDashboardFormValues = { name: string; description: string };

const validationSchema = z.object({
    name: z.string().min(1, 'Name is required'),
    description: z.string(),
});

type FormValues = z.infer<typeof validationSchema>;

export const SaveToDashboard: FC<Props> = ({
    savedData,
    dashboardName,
    dashboardUuid,
    projectUuid,
    onClose,
    defaults = DEFAULT_CHART_METADATA,
    colorPaletteUuid,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectRoute = useOptionalProjectRoute();
    const projectUrlIdentifier =
        projectRoute?.projectUrlIdentifier ?? projectUuid;
    const [dashboardInfoFromStorage, setDashboardInfoFromStorage] = useState({
        name: dashboardName,
        dashboardUuid,
    });
    const { getEditingDashboardInfo } = useDashboardStorage();
    const editingDashboardInfo = getEditingDashboardInfo();
    const { data: selectedDashboard } = useDashboardQuery({
        uuidOrSlug: dashboardUuid || undefined,
        projectUuid,
    });
    useEffect(() => {
        if (
            dashboardInfoFromStorage.name &&
            dashboardInfoFromStorage.dashboardUuid
        ) {
            return;
        }

        if (editingDashboardInfo.name && editingDashboardInfo.dashboardUuid) {
            setDashboardInfoFromStorage({
                name: editingDashboardInfo.name,
                dashboardUuid: editingDashboardInfo.dashboardUuid,
            });
        }
    }, [
        dashboardInfoFromStorage.dashboardUuid,
        dashboardInfoFromStorage.name,
        editingDashboardInfo.dashboardUuid,
        editingDashboardInfo.name,
    ]);

    const { showToastSuccess } = useToaster();
    const navigate = useNavigate();
    const isModalHosted = useIsModalHosted();
    const onModalHostChartSaved = useModalHostedChartSaved();

    const { mutateAsync: createChart } = useCreateMutation({
        redirectOnSuccess: false,
        showToastOnSuccess: false,
    });
    const {
        getUnsavedDashboardTiles,
        setUnsavedDashboardTiles,
        getDashboardActiveTabUuid,
    } = useDashboardStorage();
    const form = useForm<FormValues>({
        initialValues: {
            ...defaults,
        },
        validate: zodResolver(validationSchema),
    });

    const handleSaveChartInDashboard = useCallback(
        async (values: SaveToDashboardFormValues) => {
            if (!dashboardUuid || !projectUuid) {
                return;
            }
            const activeTabUuid = getDashboardActiveTabUuid(dashboardUuid);
            const newChartInDashboard: CreateChartInDashboard = {
                ...savedData,
                name: values.name,
                description: values.description,
                colorPaletteUuid,
                dashboardUuid,
            };
            const chart = await createChart(newChartInDashboard);
            const newTile: CreateDashboardChartTile = {
                uuid: uuid4(),
                type: DashboardTileTypes.SAVED_CHART,
                tabUuid: activeTabUuid ?? undefined,
                properties: {
                    belongsToDashboard: true,
                    savedChartUuid: chart.uuid,
                    chartName: newChartInDashboard.name,
                },
                ...getDefaultChartTileSize(savedData.chartConfig?.type),
            };

            if (isModalHosted) {
                onModalHostChartSaved?.(chart);
                showToastSuccess({
                    title: shuziBiTranslate("lightdash:template_f1559fd0cfd3", {v0: String(values.name), v1: String(dashboardName)}),
                });
                onClose();
                return;
            }

            const unsavedDashboardTiles =
                getUnsavedDashboardTiles(dashboardUuid);
            const existingTiles =
                unsavedDashboardTiles.length > 0
                    ? unsavedDashboardTiles
                    : selectedDashboard?.tiles;

            setUnsavedDashboardTiles(
                dashboardUuid,
                appendNewTilesToBottom<
                    DashboardTile | CreateDashboardChartTile
                >(existingTiles || [], [newTile]),
            );
            void navigate(
                activeTabUuid
                    ? `/projects/${projectUrlIdentifier}/dashboards/${selectedDashboard?.slug ?? dashboardUuid}/edit/tabs/${activeTabUuid}`
                    : `/projects/${projectUrlIdentifier}/dashboards/${selectedDashboard?.slug ?? dashboardUuid}/edit`,
            );
            showToastSuccess({
                title: shuziBiTranslate("lightdash:template_f1559fd0cfd3", {v0: String(values.name), v1: String(dashboardName)}),
            });
        },
        [
            savedData,
            colorPaletteUuid,
            dashboardUuid,
            createChart,
            getDashboardActiveTabUuid,
            getUnsavedDashboardTiles,
            setUnsavedDashboardTiles,
            navigate,
            projectUuid,
            projectUrlIdentifier,
            showToastSuccess,
            dashboardName,
            selectedDashboard?.tiles,
            selectedDashboard?.slug,
            isModalHosted,
            onModalHostChartSaved,
            onClose,
        , shuziBiLocale],
    );
    return (
        <form
            onSubmit={form.onSubmit((values) =>
                handleSaveChartInDashboard(values),
            )}
        >
            <Stack gap="md" p="md">
                <Stack gap="xs">
                    <TextInput
                        label={shuziBiTranslate("lightdash:ui_chart_name_381f5787")}
                        placeholder={shuziBiTranslate("lightdash:ui_eg_how_many_weekly_active_users_do_we_have_a7c511d9")}
                        required
                        {...form.getInputProps('name')}
                        data-testid="ChartCreateModal/NameInput"
                    />
                    <Textarea
                        label={shuziBiTranslate("lightdash:ui_chart_description_19ba08c6")}
                        placeholder={shuziBiTranslate("lightdash:ui_a_few_words_to_give_your_team_some_context_eff74e43")}
                        autosize
                        maxRows={3}
                        {...form.getInputProps('description')}
                    />
                </Stack>
                <Stack gap={4}>
                    <Text fw={500}><ShuziBiText i18nKey="lightdash:ui_saving_to_10689d86" />{dashboardName}<ShuziBiText i18nKey="lightdash:ui_dashboard_40b76f7c" /></Text>
                    <Text fw={400} c="dimmed" fz="xs"> <ShuziBiText i18nKey="lightdash:ui_this_chart_will_be_saved_exclusively_to_the_dashboard_741057dc" /> {dashboardName}<ShuziBiText i18nKey="lightdash:ui_keeping_your_space_clutter_free_3db2997a" /> </Text>
                </Stack>
            </Stack>

            <Group justify="flex-end" gap="sm" className={classes.footer}>
                <Button onClick={onClose} variant="default"> <ShuziBiText i18nKey="lightdash:native_filters_actions_cancel" /> </Button>

                <Button type="submit" disabled={!form.values.name}> <ShuziBiText i18nKey="lightdash:ui_save_f55495e0" /> </Button>
            </Group>
        </form>
    );
};
