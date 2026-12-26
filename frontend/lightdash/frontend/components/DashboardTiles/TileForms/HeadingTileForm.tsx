// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type DashboardHeadingTileProperties } from '@lightdash/common';
import { Stack, Switch, TextInput } from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';

interface HeadingTileFormProps {
    form: UseFormReturnType<DashboardHeadingTileProperties['properties']>;
}

const HeadingTileForm = ({ form }: HeadingTileFormProps) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Stack gap="md">
        <TextInput
            label={shuziBiTranslate("lightdash:ui_heading_text_894166e8")}
            placeholder={shuziBiTranslate("lightdash:ui_enter_heading_text_239932c6")}
            required
            {...form.getInputProps('text')}
        />
        <Switch
            label={shuziBiTranslate("lightdash:ui_display_a_divider_below_the_heading_ebc08a9e")}
            checked={form.values.showDivider ?? false}
            onChange={(e) =>
                form.setFieldValue('showDivider', e.currentTarget.checked)
            }
        />
    </Stack>
); };

export default HeadingTileForm;
