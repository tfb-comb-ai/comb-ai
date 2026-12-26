// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type DashboardMarkdownTileProperties } from '@lightdash/common';
import { Group, Stack, Switch, TextInput } from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';
import MDEditor from '@uiw/react-md-editor';
import { sanitizeMarkdown } from '@/lightdash/adapter/shims/markdown'; // SHUZI-PATCH
import { TileTitleEditor } from '@/lightdash/adapter/tile-title-editor'; // SHUZI-PATCH
import { readTitleStyle } from '@/lightdash/adapter/tile-title'; // SHUZI-PATCH

interface MarkdownTileFormProps {
    form: UseFormReturnType<DashboardMarkdownTileProperties['properties']>;
}

const MarkdownTileForm = ({ form }: MarkdownTileFormProps) => {
const shuziBiLocale = shuziBiUseLocale();

return (
        <Stack gap="md">
            {/* SHUZI-PATCH
 */}
            <TileTitleEditor
                disabled={form.values.hideFrame}
                value={{
                    title: form.values.title ?? '',
                    hideTitle: false,
                    titleStyle: readTitleStyle(form.values),
                }}
                onChange={(patch) => {
                    if (patch.title !== undefined) form.setFieldValue('title', patch.title);
                    if ('titleStyle' in patch) {
                        form.setFieldValue('titleStyle', patch.titleStyle);
                        form.setFieldValue('titleSize', undefined);
                    }
                }}
            />
            <MDEditor
                previewOptions={{ rehypePlugins: sanitizeMarkdown() }} // SHUZI-PATCH
                preview="edit"
                maxHeight={300}
                minHeight={100}
                visibleDragbar
                overflow={false}
                {...form.getInputProps('content')}
            />
            <Switch
                label={<Group gap="xs"><ShuziBiText i18nKey="lightdash:ui_show_tile_frame_2da0fe39" /></Group>}
                checked={!form.values.hideFrame}
                onChange={(e) =>
                    form.setFieldValue('hideFrame', !e.currentTarget.checked)
                }
            />
        </Stack>
    );
};

export default MarkdownTileForm;
