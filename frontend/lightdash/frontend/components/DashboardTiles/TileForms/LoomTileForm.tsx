// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type DashboardLoomTileProperties } from '@lightdash/common';
import { ActionIcon, Flex, Stack, TextInput } from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';
import { IconEye, IconEyeOff } from '@tabler/icons-react';
import MantineIcon from '../../common/MantineIcon';

interface LoomTileFormProps {
    form: UseFormReturnType<DashboardLoomTileProperties['properties']>;
    withHideTitle: boolean;
}

const LoomTileForm = ({ form, withHideTitle }: LoomTileFormProps) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Stack gap="md">
        <Flex
            align={form.getInputProps('title').error ? 'center' : 'flex-end'}
            gap="xs"
        >
            <TextInput
                label={shuziBiTranslate("lightdash:ui_title_eaf7576f")}
                placeholder={shuziBiTranslate("lightdash:ui_tile_title_17c7254d")}
                flex={1}
                required
                disabled={form.values.hideTitle}
                {...form.getInputProps('title')}
            />
            {withHideTitle && (
                <ActionIcon
                    size="lg"
                    onClick={() => {
                        form.setFieldValue('hideTitle', !form.values.hideTitle);
                    }}
                >
                    <MantineIcon
                        icon={form.values.hideTitle ? IconEyeOff : IconEye}
                    />
                </ActionIcon>
            )}
        </Flex>

        <TextInput
            name="url"
            label={shuziBiTranslate("lightdash:ui_loom_url_55eb0936")}
            placeholder={shuziBiTranslate("lightdash:ui_e_g_https_www_loom_com_share_1234567890_ad1c7ea4")}
            required
            {...form.getInputProps('url')}
        />
    </Stack>
); };

export default LoomTileForm;
