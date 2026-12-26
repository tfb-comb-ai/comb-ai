// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type Dashboard } from '@lightdash/common';
import {
    Button,
    Stack,
    Textarea,
    TextInput,
    type ModalProps,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconLayoutDashboard } from '@tabler/icons-react';
import { useEffect, type FC } from 'react';
import { useColorPalettes } from '../../../hooks/appearance/useOrganizationAppearance';
import {
    useDashboardQuery,
    useUpdateDashboard,
} from '../../../hooks/dashboard/useDashboard';
import useHealth from '../../../hooks/health/useHealth';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import Callout from '../Callout';
import MantineModal from '../MantineModal';
import { PalettePicker } from '../PalettePicker/PalettePicker';
import { UserSelect } from '../UserSelect';

interface DashboardUpdateModalProps {
    opened: ModalProps['opened'];
    onClose: ModalProps['onClose'];
    uuid: string;
    onConfirm?: () => void;
}

type FormState = Pick<Dashboard, 'name' | 'description'> & {
    colorPaletteUuid: string | null;
    ownerUserUuid: string | null;
};

const DashboardUpdateModal: FC<DashboardUpdateModalProps> = ({
    uuid,
    onConfirm,
    ...modalProps
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const { data: dashboard, isInitialLoading } = useDashboardQuery({
        uuidOrSlug: uuid,
        projectUuid,


        includeUnpublishedDraft: true,
    });
    const { data: palettes = [] } = useColorPalettes();
    const { data: health } = useHealth();
    const { mutateAsync, isLoading: isUpdating } = useUpdateDashboard(
        uuid,
        projectUuid,
    );

    const form = useForm<FormState>({
        initialValues: {
            name: '',
            description: '',
            colorPaletteUuid: null,
            ownerUserUuid: null,
        },
    });

    const { setValues } = form;

    useEffect(() => {
        if (!dashboard) return;

        setValues({
            name: dashboard.name,
            description: dashboard.description ?? '',
            colorPaletteUuid: dashboard.colorPaletteUuid ?? null,
            ownerUserUuid: dashboard.owner?.userUuid ?? null,
        });
    }, [dashboard, setValues]);

    if (isInitialLoading || !dashboard) {
        return null;
    }

    const overrideActive =
        !!health?.appearance.overrideColorPalette &&
        health.appearance.overrideColorPalette.length > 0;

    const handleConfirm = form.onSubmit(async (data) => {
        await mutateAsync({
            name: data.name,
            description: data.description,
            colorPaletteUuid: data.colorPaletteUuid,
            ownerUserUuid: data.ownerUserUuid,
        });
        onConfirm?.();
    });

    return (
        <MantineModal
            title={shuziBiTranslate("lightdash:ui_update_dashboard_6f0d6db6")}
            {...modalProps}
            icon={IconLayoutDashboard}
            actions={
                <Button
                    disabled={!form.isValid()}
                    loading={isUpdating}
                    type="submit"
                    form="update-dashboard"
                > <ShuziBiText i18nKey="lightdash:ui_save_f55495e0" /> </Button>
            }
        >
            <form
                id="update-dashboard"
                title={shuziBiTranslate("lightdash:ui_update_dashboard_6f0d6db6")}
                onSubmit={handleConfirm}
            >
                <Stack>
                    <TextInput
                        label={shuziBiTranslate("lightdash:ui_name_fe11d138")}
                        required
                        placeholder={shuziBiTranslate("lightdash:ui_eg_kpi_dashboards_a09b4d50")}
                        disabled={isUpdating}
                        {...form.getInputProps('name')}
                    />

                    <Textarea
                        label={shuziBiTranslate("lightdash:ui_description_eb78cff1")}
                        placeholder={shuziBiTranslate("lightdash:ui_a_few_words_to_give_your_team_some_context_eff74e43")}
                        disabled={isUpdating}
                        autosize
                        maxRows={3}
                        {...form.getInputProps('description')}
                    />

                    <UserSelect
                        label={shuziBiTranslate("lightdash:ui_owner_0ea1c978")}
                        placeholder={shuziBiTranslate("lightdash:ui_assign_an_owner_79a5d380")}
                        value={form.values.ownerUserUuid}
                        onChange={(next) =>
                            form.setFieldValue('ownerUserUuid', next)
                        }
                        disabled={isUpdating}
                        clearable
                    />

                    {overrideActive && (
                        <Callout variant="info"> <ShuziBiText i18nKey="lightdash:ui_a_color_palette_override_is_set_in_your_instance_configuration_dashboard_level_selection_is_disabled_while_the_override_is_active_ca4d2b3d" /> </Callout>
                    )}

                    <PalettePicker
                        label={shuziBiTranslate("lightdash:ui_color_palette_527de299")}
                        size="sm"
                        value={form.values.colorPaletteUuid}
                        onChange={(next) =>
                            form.setFieldValue('colorPaletteUuid', next)
                        }
                        palettes={palettes}
                        parentLabel={dashboard.spaceName}
                        disabled={overrideActive || isUpdating}
                    />
                </Stack>
            </form>
        </MantineModal>
    );
};

export default DashboardUpdateModal;
