// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Badge, Tooltip } from '@mantine/core';
import type { FC } from 'react';

type Props = {
    tooltipLabel?: string;
};






export const BetaBadge: FC<Props> = ({
    tooltipLabel = 'This feature is currently in beta. It might cause unexpected results and is subject to change.',
}) => {
    return (
        <Tooltip label={tooltipLabel}>
            <Badge color="indigo" size="xs" fz="xs"> <ShuziBiText i18nKey="lightdash:ui_beta_2fa3ab5d" /> </Badge>
        </Tooltip>
    );
};
