// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Stack, TextInput } from '@mantine/core';
import { type FC } from 'react';
import { type SpaceModalBody } from '.';
import { useColorPalettes } from '../../../hooks/appearance/useOrganizationAppearance';
import useHealth from '../../../hooks/health/useHealth';
import { useProject } from '../../../hooks/useProject';
import Callout from '../Callout';
import { PalettePicker } from '../PalettePicker/PalettePicker';

type Props = SpaceModalBody & {
    projectUuid: string;
};

const UpdateSpaceModalContent: FC<Props> = ({ form, projectUuid }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { data: project } = useProject(projectUuid);
    const { data: palettes = [] } = useColorPalettes();
    const { data: health } = useHealth();

    const overrideActive =
        !!health?.appearance.overrideColorPalette &&
        health.appearance.overrideColorPalette.length > 0;

    const parentBreadcrumb =
        form.values.breadcrumbs && form.values.breadcrumbs.length >= 2
            ? form.values.breadcrumbs[form.values.breadcrumbs.length - 2]
            : undefined;
    const parentLabel = parentBreadcrumb?.name ?? project?.name ?? 'project';

    return (
        <Stack gap="md">
            <TextInput
                {...form.getInputProps('name')}
                label={shuziBiTranslate("lightdash:ui_enter_a_memorable_name_for_your_space_ed8ed646")}
                placeholder={shuziBiTranslate("lightdash:ui_eg_kpis_87416dd9")}
            />
            {overrideActive && (
                <Callout variant="info"> <ShuziBiText i18nKey="lightdash:ui_a_color_palette_override_is_set_in_your_instance_configuration_space_level_selection_is_disabled_while_the_override_is_active_d717e92c" /> </Callout>
            )}
            <PalettePicker
                label={shuziBiTranslate("lightdash:ui_color_palette_527de299")}
                size="sm"
                value={form.values.colorPaletteUuid ?? null}
                onChange={(next) =>
                    form.setFieldValue('colorPaletteUuid', next)
                }
                palettes={palettes}
                parentLabel={parentLabel}
                disabled={overrideActive}
            />
        </Stack>
    );
};

export default UpdateSpaceModalContent;
