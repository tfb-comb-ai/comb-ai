// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Group, Text, Tooltip } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../MantineIcon';


const TotalNotComputableCell: FC<{ reason: string }> = ({ reason }) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Tooltip maw={360} multiline label={reason}>
        <Group
            component="span"
            gap={4}
            justify="flex-end"
            wrap="nowrap"
            c="dimmed"
            w="100%"
            style={{ cursor: 'help' }}
            aria-label={shuziBiTranslate("lightdash:template_638fdd920adc", {v0: String(reason)})}
        >
            <MantineIcon icon={IconInfoCircle} size={14} />
            <Text component="span" size="xs" c="inherit"> <ShuziBiText i18nKey="lightdash:ui_no_total_276a20cf" /> </Text>
        </Group>
    </Tooltip>
); };

export default TotalNotComputableCell;
