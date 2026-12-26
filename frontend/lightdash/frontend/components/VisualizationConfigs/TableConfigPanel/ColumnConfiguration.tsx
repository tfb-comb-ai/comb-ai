// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ActionIcon,
    Box,
    Group,
    Text,
    TextInput,
    Tooltip,
} from '@mantine/core';
import { useDebouncedState } from '@mantine/hooks';
import {
    IconEye,
    IconEyeOff,
    IconLock,
    IconLockOpen,
    IconX,
} from '@tabler/icons-react';
import { useState, type FC } from 'react';
import {
    getRowDims,
    isFieldSubtotalGroupingLevel,
} from '../../../utils/pivotSubtotalGrouping';
import MantineIcon from '../../common/MantineIcon';
import {
    isTableVisualizationConfig,
    type VisualizationConfigTable,
} from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import styles from './ColumnConfiguration.module.css';

type ColumnConfigurationInputProps = Pick<
    ColumnConfigurationProps,
    'fieldId'
> & {
    chartConfig: VisualizationConfigTable['chartConfig'];
};

const ColumnConfigurationInput: FC<ColumnConfigurationInputProps> = ({
    fieldId,
    chartConfig: {
        updateColumnProperty,
        isColumnVisible,
        getFieldLabelOverride,
        getFieldLabelDefault,
    },
}) => {
    const [value, setValue] = useDebouncedState(
        getFieldLabelOverride(fieldId) ?? getFieldLabelDefault(fieldId),
        500,
    );

    return (
        <TextInput
            size="xs"
            disabled={!isColumnVisible(fieldId)}
            placeholder={getFieldLabelDefault(fieldId)}
            defaultValue={value}
            onChange={(e) => {
                setValue(e.currentTarget.value);
                updateColumnProperty(fieldId, {
                    name: e.currentTarget.value,
                });
            }}
        />
    );
};

export type ColumnConfigurationProps = {
    fieldId: string;




    syncFreezeWith?: string[];





    hideFreezeToggle?: boolean;
};

const ColumnConfiguration: FC<ColumnConfigurationProps> = ({
    fieldId,
    syncFreezeWith,
    hideFreezeToggle = false,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { pivotDimensions, visualizationConfig, resultsData } =
        useVisualizationContext();

    const [isShowTooltipVisible, setShowTooltipVisible] = useState(false);
    const [isFreezeTooltipVisible, setFreezeTooltipVisible] = useState(false);

    if (!isTableVisualizationConfig(visualizationConfig)) return null;

    const {
        updateColumnProperty,
        isColumnVisible,
        isColumnFrozen,
        columnProperties,
    } = visualizationConfig.chartConfig;

    const columnWidth = columnProperties[fieldId]?.width;
    const isPivotingDimension = pivotDimensions?.includes(fieldId);



    const showSubtotals =
        isTableVisualizationConfig(visualizationConfig) &&
        (visualizationConfig.chartConfig.showSubtotals ?? false);
    const dimensions = resultsData?.metricQuery?.dimensions ?? [];
    const rowDims = getRowDims(dimensions, pivotDimensions);
    const isSubtotalGroupingLevel = isFieldSubtotalGroupingLevel(
        fieldId,
        rowDims,
        showSubtotals,
    );


    const shouldShowFreezeToggle = !isPivotingDimension && !hideFreezeToggle;




    const isFrozenForDisplay = syncFreezeWith
        ? syncFreezeWith.some((id) => isColumnFrozen(id))
        : isColumnFrozen(fieldId);
    const handleFreezeToggle = () => {
        const next = !isFrozenForDisplay;
        if (syncFreezeWith) {
            syncFreezeWith.forEach((id) =>
                updateColumnProperty(id, { frozen: next }),
            );
        } else {
            updateColumnProperty(fieldId, { frozen: next });
        }
    };

    return (
        <Group gap="xs" wrap="nowrap" flex={1}>
            <Box flex={1}>
                <ColumnConfigurationInput
                    fieldId={fieldId}
                    chartConfig={visualizationConfig.chartConfig}
                />
            </Box>

            <Tooltip
                position="top"
                opened={isShowTooltipVisible}
                label={
                    isSubtotalGroupingLevel
                        ? "Cannot hide while it's a subtotal grouping level"
                        : isColumnVisible(fieldId)
                          ? shuziBiTranslate("lightdash:ui_hide_column_b05607ca")
                          : 'Show column'
                }
            >
                <Box
                    onMouseEnter={() => setShowTooltipVisible(true)}
                    onMouseLeave={() => setShowTooltipVisible(false)}
                >
                    <ActionIcon
                        disabled={isSubtotalGroupingLevel}
                        variant="light"
                        onClick={() => {







                            setShowTooltipVisible(false);
                            if (!isSubtotalGroupingLevel) {
                                updateColumnProperty(fieldId, {
                                    visible: !isColumnVisible(fieldId),
                                });
                            }
                        }}
                    >
                        <MantineIcon
                            icon={
                                isColumnVisible(fieldId) ? IconEye : IconEyeOff
                            }
                        />
                    </ActionIcon>
                </Box>
            </Tooltip>

            {shouldShowFreezeToggle ? (
                <Tooltip
                    position="top"
                    opened={isFreezeTooltipVisible}
                    label={
                        isFrozenForDisplay ? 'Unfreeze column' : 'Freeze column'
                    }
                >
                    <Box
                        onMouseEnter={() => setFreezeTooltipVisible(true)}
                        onMouseLeave={() => setFreezeTooltipVisible(false)}
                    >
                        <ActionIcon
                            variant="light"
                            onClick={() => {

                                setFreezeTooltipVisible(false);
                                handleFreezeToggle();
                            }}
                        >
                            <MantineIcon
                                icon={
                                    isFrozenForDisplay ? IconLock : IconLockOpen
                                }
                            />
                        </ActionIcon>
                    </Box>
                </Tooltip>
            ) : null}

            {columnWidth !== undefined ? (
                <Tooltip position="top" label={shuziBiTranslate("lightdash:ui_reset_column_width_to_auto_473bfecc")}>
                    <Group
                        gap={2}
                        wrap="nowrap"
                        className={styles.widthBadge}
                        bg="ldGray.1"
                        px={4}
                        py={2}
                        onClick={() => {
                            updateColumnProperty(fieldId, {
                                width: undefined,
                            });
                        }}
                    >
                        <Text size="xs" c="dimmed">
                            {Math.round(columnWidth)}<ShuziBiText i18nKey="lightdash:ui_px_30389207" /> </Text>
                        <ActionIcon size="xs" variant="transparent">
                            <IconX size={12} />
                        </ActionIcon>
                    </Group>
                </Tooltip>
            ) : null}
        </Group>
    );
};

export default ColumnConfiguration;
