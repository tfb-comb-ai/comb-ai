// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { type RegistryChartTypeReleaseStage } from '@lightdash/common';
import { Badge } from '@mantine/core';
import { type FC } from 'react';


const ChartTypeReleaseStageBadge: FC<{
    stage: RegistryChartTypeReleaseStage;
}> = ({ stage }) => {
    if (stage === 'stable') return null;
    if (stage === 'beta') {
        return (
            <Badge size="xs" variant="light" color="yellow"> <ShuziBiText i18nKey="lightdash:ui_beta_2fa3ab5d" /> </Badge>
        );
    }
    return (
        <Badge size="xs" variant="light" color="orange"> <ShuziBiText i18nKey="lightdash:ui_pre_release_96295662" /> </Badge>
    );
};

export default ChartTypeReleaseStageBadge;
