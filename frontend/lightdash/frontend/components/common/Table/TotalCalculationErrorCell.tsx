// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { getErrorMessage, isApiError } from '@lightdash/common';
import { Group, Text, Tooltip } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../MantineIcon';

const TotalCalculationErrorCell: FC<{ error: unknown }> = ({ error }) => {
const shuziBiLocale = shuziBiUseLocale();

    const message = isApiError(error)
        ? error.error.message
        : getErrorMessage(error);

    return (
        <Tooltip maw={500} label={message}>
            <Group
                component="span"
                gap={4}
                justify="flex-end"
                wrap="nowrap"
                c="red.6"
                w="100%"
                style={{ cursor: 'help' }}
                aria-label={shuziBiTranslate("lightdash:template_d6884690dedb", {v0: String(message)})}
            >
                <MantineIcon icon={IconAlertCircle} size={14} />
                <Text component="span" size="xs" fw={600} c="inherit"> <ShuziBiText i18nKey="lightdash:ui_error_9c1c9375" /> </Text>
            </Group>
        </Tooltip>
    );
};

export default TotalCalculationErrorCell;
