// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { isDimension } from '@lightdash/common';
import { useMemo, type ComponentProps, type FC } from 'react';
import {
    selectSavedChart,
    selectUnsavedColorPaletteUuid,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { explorerActions } from '../../../features/explorer/store/explorerSlice';
import { useColorPalettes } from '../../../hooks/appearance/useOrganizationAppearance';
import useHealth from '../../../hooks/health/useHealth';
import Callout from '../../common/Callout';
import { PalettePicker } from '../../common/PalettePicker/PalettePicker';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from './Config';

type Props = {
    size?: ComponentProps<typeof PalettePicker>['size'];
};

export const ColorPaletteSection: FC<Props> = ({ size = 'sm' }) => {
    const dispatch = useExplorerDispatch();
    const savedChart = useExplorerSelector(selectSavedChart);
    const value = useExplorerSelector(selectUnsavedColorPaletteUuid);
    const { data: palettes = [] } = useColorPalettes();
    const { data: health } = useHealth();
    const { pivotDimensions, itemsMap } = useVisualizationContext();

    const overrideActive =
        !!health?.appearance.overrideColorPalette &&
        health.appearance.overrideColorPalette.length > 0;

    const pivotDimsWithFixedColors = useMemo(() => {
        if (!pivotDimensions?.length || !itemsMap) return [];
        return pivotDimensions.flatMap((fieldId) => {
            const item = itemsMap[fieldId];
            if (
                item &&
                isDimension(item) &&
                item.colors &&
                Object.keys(item.colors).length > 0
            ) {
                return [item];
            }
            return [];
        });
    }, [pivotDimensions, itemsMap]);

    const inheritedSourceName =
        savedChart?.resolvedColorPalette.source.type === 'chart' ||
        savedChart?.resolvedColorPalette.source.type === 'config' ||
        savedChart?.resolvedColorPalette.source.type === 'default'
            ? (savedChart.spaceName ?? 'Org default')
            : (savedChart?.resolvedColorPalette.source.name ?? 'Org default');

    return (
        <Config>
            <Config.Section>
                <Config.Heading><ShuziBiText i18nKey="lightdash:ui_color_palette_527de299" /></Config.Heading>
                {overrideActive && (
                    <Callout variant="info"> <ShuziBiText i18nKey="lightdash:ui_a_color_palette_override_is_set_in_your_instance_configuration_chart_level_selection_is_disabled_while_the_override_is_active_4c567ab3" /> </Callout>
                )}
                {!overrideActive && pivotDimsWithFixedColors.length > 0 && (
                    <Callout variant="info">
                        {pivotDimsWithFixedColors.length === 1
                            ? `"${pivotDimsWithFixedColors[0].label}" has fixed colors defined in the data model.`
                            : `${pivotDimsWithFixedColors.length} pivoted dimensions have fixed colors defined in the data model.`}{' '} <ShuziBiText i18nKey="lightdash:ui_those_values_will_keep_their_assigned_colors_regardless_of_the_palette_selected_here_cfedcf9e" /> </Callout>
                )}
                <PalettePicker
                    size={size}
                    value={value}
                    onChange={(next) =>
                        dispatch(explorerActions.setColorPaletteUuid(next))
                    }
                    palettes={palettes}
                    parentLabel={inheritedSourceName}
                    disabled={overrideActive}
                    showPreview={false}
                />
            </Config.Section>
        </Config>
    );
};
