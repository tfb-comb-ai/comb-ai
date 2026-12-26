// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Badge } from '@mantine/core';
import { type FC } from 'react';


const OfficialChartTypeBadge: FC = () => (
    <Badge size="xs" variant="light" color="violet"> <ShuziBiText i18nKey="lightdash:ui_built_by_lightdash_0e838359" /> </Badge>
);

export default OfficialChartTypeBadge;
