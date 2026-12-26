// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Tooltip } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../../../components/common/MantineIcon';

type Props = {
    paramKey: string;
};

export const ShadowedReservedNameWarning: FC<Props> = ({ paramKey }) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Tooltip
        position="top"
        maw={350}
        label={shuziBiTranslate("lightdash:template_0c6fa4e2ec94", {v0: String(paramKey)})}
    >
        <MantineIcon size="sm" icon={IconAlertTriangle} color="yellow.7" />
    </Tooltip>
); };
