// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { type DataAppViz } from '@lightdash/common';
import { Text } from '@mantine/core';
import { type FC } from 'react';
import { Config } from '../common/Config';
import { type CustomChartTypeOption } from './customChartTypeOption';
import CustomChartTypePicker from './CustomChartTypePicker';

type Props = {
    projectUuid: string;
    selected: CustomChartTypeOption | null;
    selectedDataAppViz: DataAppViz | null;


    hasColumns: boolean;
    onSelectVega: () => void;
    onSelectProjectType: (dataAppViz: DataAppViz) => void;

    onClear: (() => void) | null;

    onCreateNew: (() => void) | null;

    onBrowseGallery: (() => void) | null;
};






const CustomChartTypeSection: FC<Props> = ({
    projectUuid,
    selected,
    selectedDataAppViz,
    hasColumns,
    onSelectVega,
    onSelectProjectType,
    onClear,
    onCreateNew,
    onBrowseGallery,
}) => (
    <Config>
        <Config.Section>
            <Config.Heading><ShuziBiText i18nKey="lightdash:ui_custom_chart_type_d939d51d" /></Config.Heading>
            <CustomChartTypePicker
                projectUuid={projectUuid}
                selected={selected}
                selectedDataAppViz={selectedDataAppViz}
                disabled={!hasColumns}
                onSelectVega={onSelectVega}
                onSelectProjectType={onSelectProjectType}
                onClear={onClear}
                onCreateNew={onCreateNew}
                onBrowseGallery={onBrowseGallery}
            />
            {!hasColumns && (
                <Text c="dimmed" size="xs"> <ShuziBiText i18nKey="lightdash:ui_run_your_query_to_pick_a_custom_chart_type_c898bdc7" /> </Text>
            )}
        </Config.Section>
    </Config>
);

export default CustomChartTypeSection;
