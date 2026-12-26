// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Stack, Text } from '@mantine/core';
import { type FC } from 'react';

const InvalidSeriesConfiguration: FC<{ itemId: string }> = ({ itemId }) => {
    return (
        <Stack>
            <Text c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_tried_to_reference_field_with_unknown_id_89392b36" /> {itemId}
            </Text>
        </Stack>
    );
};

export default InvalidSeriesConfiguration;
