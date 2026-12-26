// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { getItemId, type CompactOrAlias } from '@lightdash/common';
import { ActionIcon, Group, Select, Tooltip } from '@mantine/core';
import {
    IconEye,
    IconEyeOff,
    IconTable,
    IconTableOff,
} from '@tabler/icons-react';
import { type FC } from 'react';
import FieldSelect from '../../common/FieldSelect';
import MantineIcon from '../../common/MantineIcon';
import { isBigNumberVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';
import { LabelEditor } from '../common/LabelEditor';
import { StyleOptions } from './common';

export const Layout: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap } = useVisualizationContext();

    if (!isBigNumberVisualizationConfig(visualizationConfig)) return null;

    const {
        bigNumberLabel,
        defaultLabel,
        setBigNumberLabel,
        bigNumberStyle,
        setBigNumberStyle,
        setBigNumberComparisonStyle,
        showStyle,
        selectedField: selectedFieldId,
        setSelectedField,
        getField,
        showBigNumberLabel,
        setShowBigNumberLabel,
        showTableNamesInLabel,
        setShowTableNamesInLabel,
        granularityFields,
    } = visualizationConfig.chartConfig;

    const selectedField = getField(selectedFieldId);

    return (
        <Config>
            <Config.Section>
                <Config.Heading><ShuziBiText i18nKey="lightdash:ui_field_9a346a5c" /></Config.Heading>
                <FieldSelect
                    label={shuziBiTranslate("lightdash:ui_selected_field_7fc0b9cf")}
                    item={selectedField}
                    items={Object.values(itemsMap ?? {})}
                    onChange={(newValue) => {
                        setSelectedField(
                            newValue ? getItemId(newValue) : undefined,
                        );
                    }}
                    hasGrouping
                />

                {showStyle && (
                    <Select
                        label={shuziBiTranslate("lightdash:ui_format_d91677e9")}
                        data={StyleOptions.map(option => ({ ...option }))}
                        value={bigNumberStyle ?? ''}
                        onChange={(newValue) => {
                            if (!newValue) {
                                setBigNumberStyle(undefined);
                                setBigNumberComparisonStyle(undefined);
                            } else {
                                setBigNumberStyle(newValue as CompactOrAlias);
                                setBigNumberComparisonStyle(
                                    newValue as CompactOrAlias,
                                );
                            }
                        }}
                    />
                )}

                <Group gap="xs" align="flex-start" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                        <LabelEditor
                            label={shuziBiTranslate("lightdash:ui_label_cf667fec")}
                            value={bigNumberLabel ?? ''}
                            placeholder={defaultLabel}
                            onChange={setBigNumberLabel}
                            fields={granularityFields}
                            readOnly={!showBigNumberLabel}
                        />
                    </div>

                    <Group gap={4} wrap="nowrap" mt={25}>
                        <Tooltip
                            label={
                                bigNumberLabel
                                    ? 'Clear custom label to toggle table names'
                                    : showTableNamesInLabel
                                      ? 'Hide table names in label'
                                      : 'Show table names in label'
                            }
                        >
                            <ActionIcon
                                onClick={() => {
                                    if (!bigNumberLabel) {
                                        setShowTableNamesInLabel(
                                            !showTableNamesInLabel,
                                        );
                                    }
                                }}
                                disabled={!!bigNumberLabel}
                            >
                                <MantineIcon
                                    icon={
                                        showTableNamesInLabel
                                            ? IconTable
                                            : IconTableOff
                                    }
                                />
                            </ActionIcon>
                        </Tooltip>
                        <ActionIcon
                            onClick={() => {
                                setShowBigNumberLabel(!showBigNumberLabel);
                            }}
                        >
                            <MantineIcon
                                icon={showBigNumberLabel ? IconEye : IconEyeOff}
                            />
                        </ActionIcon>
                    </Group>
                </Group>
            </Config.Section>
        </Config>
    );
};
