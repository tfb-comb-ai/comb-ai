// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type DashboardBasicDetails,
    type SpaceSummary,
} from '@lightdash/common';
import {
    Anchor,
    Group,
    Loader,
    Select,
    Stack,
    Textarea,
    TextInput,
} from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';
import { IconArrowLeft, IconPlus } from '@tabler/icons-react';
import { useMemo } from 'react';
import MantineIcon from '../../MantineIcon';
import {
    type SaveToDashboardFormType,
    type SaveToSpaceFormType,
} from './types';

type Props<T extends SaveToDashboardFormType & SaveToSpaceFormType> = {
    form: UseFormReturnType<T>;
    spaces: SpaceSummary[] | undefined;
    dashboards: DashboardBasicDetails[] | undefined;
    isLoading: boolean;
    isCreatingNewDashboard: boolean;
    onStartCreatingNewDashboard: () => void;
    onCancelCreatingNewDashboard: () => void;
    isCreatingNewSpaceForDashboard: boolean;
    onStartCreatingNewSpaceForDashboard: () => void;
    onCancelCreatingNewSpaceForDashboard: () => void;
};

const SaveToDashboardForm = <
    T extends SaveToDashboardFormType & SaveToSpaceFormType,
>({
    form,
    spaces = [],
    dashboards = [],
    isLoading,
    isCreatingNewDashboard,
    onStartCreatingNewDashboard,
    onCancelCreatingNewDashboard,
    isCreatingNewSpaceForDashboard,
    onStartCreatingNewSpaceForDashboard,
    onCancelCreatingNewSpaceForDashboard,
}: Props<T>) => {
const shuziBiLocale = shuziBiUseLocale();

    const groupedDashboardItems = useMemo(() => {
        const groupedBySpace = dashboards.reduce<
            Record<string, { value: string; label: string }[]>
        >((acc, d) => {
            const spaceName =
                spaces.find((s) => s.uuid === d.spaceUuid)?.name ?? 'Other';
            if (!acc[spaceName]) acc[spaceName] = [];
            acc[spaceName].push({ value: d.uuid, label: d.name });
            return acc;
        }, {});

        return Object.entries(groupedBySpace).map(([group, items]) => ({
            group,
            items,
        }));
    }, [dashboards, spaces]);

    if (isCreatingNewDashboard) {
        return (
            <Stack gap="md">
                <TextInput
                    id="new-dashboard-name"
                    label={shuziBiTranslate("lightdash:ui_name_your_dashboard_23bf614d")}
                    placeholder={shuziBiTranslate("lightdash:ui_eg_kpi_dashboard_1c34da16")}
                    required
                    {...form.getInputProps('newDashboardName')}
                    value={form.values.newDashboardName ?? ''}
                />
                <Textarea
                    id="new-dashboard-description"
                    label={shuziBiTranslate("lightdash:ui_dashboard_description_f6d35834")}
                    placeholder={shuziBiTranslate("lightdash:ui_a_few_words_to_give_your_team_some_context_eff74e43")}
                    autosize
                    maxRows={3}
                    {...form.getInputProps('newDashboardDescription')}
                    value={form.values.newDashboardDescription ?? ''}
                />
                {!isCreatingNewSpaceForDashboard && spaces.length > 0 ? (
                    <>
                        <Select
                            id="new-dashboard-space"
                            label={shuziBiTranslate("lightdash:ui_select_a_space_3e02de83")}
                            data={spaces.map((s) => ({
                                value: s.uuid,
                                label: s.name,
                            }))}
                            searchable
                            required
                            {...form.getInputProps('spaceUuid')}
                            value={form.values.spaceUuid ?? null}
                        />
                        <Anchor
                            component="span"
                            onClick={onStartCreatingNewSpaceForDashboard}
                        >
                            <Group gap="two">
                                <MantineIcon icon={IconPlus} /> <ShuziBiText i18nKey="lightdash:ui_create_new_space_1ac72a83" /> </Group>
                        </Anchor>
                    </>
                ) : (
                    <>
                        <TextInput
                            id="new-dashboard-new-space"
                            label={shuziBiTranslate("lightdash:ui_name_your_new_space_54bba346")}
                            placeholder={shuziBiTranslate("lightdash:ui_eg_kpis_87416dd9")}
                            required
                            {...form.getInputProps('newSpaceName')}
                            value={form.values.newSpaceName ?? ''}
                        />
                        {spaces.length > 0 && (
                            <Anchor
                                component="span"
                                onClick={onCancelCreatingNewSpaceForDashboard}
                            >
                                <Group gap="two">
                                    <MantineIcon icon={IconArrowLeft} /> <ShuziBiText i18nKey="lightdash:ui_save_to_existing_space_3334077d" /> </Group>
                            </Anchor>
                        )}
                    </>
                )}
                {dashboards.length > 0 && (
                    <Anchor
                        component="span"
                        onClick={onCancelCreatingNewDashboard}
                    >
                        <Group gap="two">
                            <MantineIcon icon={IconArrowLeft} /> <ShuziBiText i18nKey="lightdash:ui_save_to_existing_dashboard_94346477" /> </Group>
                    </Anchor>
                )}
            </Stack>
        );
    }

    return (
        <Stack gap="md">
            <Select
                id="select-dashboard"
                label={shuziBiTranslate("lightdash:ui_dashboard_de657d5b")}
                data={groupedDashboardItems}
                rightSection={isLoading ? <Loader size="xs" /> : undefined}
                searchable
                nothingFoundMessage="No matching dashboards found"
                required
                {...form.getInputProps('dashboardUuid')}
                value={form.values.dashboardUuid ?? null}
            />
            <Anchor component="span" onClick={onStartCreatingNewDashboard}>
                <Group gap="two">
                    <MantineIcon icon={IconPlus} /> <ShuziBiText i18nKey="lightdash:ui_create_new_dashboard_bf3bfa42" /> </Group>
            </Anchor>
        </Stack>
    );
};

export default SaveToDashboardForm;
