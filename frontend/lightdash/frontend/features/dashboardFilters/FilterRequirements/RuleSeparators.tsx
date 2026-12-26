// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Divider, Text } from '@mantine/core';
import { type FC } from 'react';

export const AndSeparator: FC = () => (
    <Divider
        label={
            <Text size="10px" fw={600} c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_and_9152d9e7" /> </Text>
        }
        labelPosition="center"
    />
);

export const OrSeparator: FC = () => (
    <Divider
        label={
            <Text size="10px" fw={500} c="ldGray.5"> <ShuziBiText i18nKey="lightdash:ui_or_b35d71ed" /> </Text>
        }
        labelPosition="center"
    />
);
