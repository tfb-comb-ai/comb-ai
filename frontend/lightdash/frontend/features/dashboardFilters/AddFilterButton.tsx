// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { FeatureFlags, type DashboardFilterRule } from '@lightdash/common';
import { Button, Divider, Group, Popover, Text, Tooltip } from '@mantine/core';
import { useDisclosure, useId } from '@mantine/hooks';
import { IconEye, IconEyeOff, IconRotate2 } from '@tabler/icons-react';
import { useCallback, useMemo, type FC } from 'react';
import MantineIcon from '../../components/common/MantineIcon';
import { useUiStrings } from '../../ee/providers/Embed/useUiStrings';
import { useServerFeatureFlag } from '../../hooks/useServerOrClientFeatureFlag';
import useDashboardContext from '../../providers/Dashboard/useDashboardContext';
import useDashboardTileStatusContext from '../../providers/Dashboard/useDashboardTileStatusContext';
import FilterConfiguration from './FilterConfiguration';

type Props = {
    isEditMode: boolean;
    activeTabUuid: string | undefined;
    openPopoverId: string | undefined;
    onPopoverOpen: (popoverId: string) => void;
    onPopoverClose: () => void;
    onSave: (value: DashboardFilterRule) => void;
    onResetDashboardFilters: () => void;

    triggerClassName?: string;
    dropdownClassName?: string;




    unsavedFiltersTooltip?: string | null;
};

const AddFilterButton: FC<Props> = ({
    isEditMode,
    activeTabUuid,
    openPopoverId,
    onPopoverOpen,
    onPopoverClose,
    onSave,
    onResetDashboardFilters,
    triggerClassName,
    dropdownClassName,
    unsavedFiltersTooltip,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const popoverId = useId();
    const getUiString = useUiStrings();
    const isAddFilterDisabled = useDashboardContext(
        (c) => c.isAddFilterDisabled,
    );
    const setIsAddFilterDisabled = useDashboardContext(
        (c) => c.setIsAddFilterDisabled,
    );
    const dashboardTiles = useDashboardContext((c) => c.dashboardTiles);
    const dashboardTabs = useDashboardContext((c) => c.dashboardTabs);
    const allFilterableFields = useDashboardContext(
        (c) => c.allFilterableFields,
    );
    const allFilterableMetrics = useDashboardContext(
        (c) => c.allFilterableMetrics,
    );
    const { data: metricDashboardFiltersFlag } = useServerFeatureFlag(
        FeatureFlags.MetricDashboardFilters,
    );
    const isMetricFiltersEnabled =
        metricDashboardFiltersFlag?.enabled ?? (process.env.NODE_ENV !== "production");
    const sqlChartTilesMetadata = useDashboardTileStatusContext(
        (c) => c.sqlChartTilesMetadata,
    );
    const disabled = useMemo(() => {
        return (
            !allFilterableFields &&
            Object.keys(sqlChartTilesMetadata).length === 0
        );
    }, [allFilterableFields, sqlChartTilesMetadata]);
    const filterableFieldsByTileUuid = useDashboardContext(
        (c) => c.filterableFieldsByTileUuid,
    );
    const isLoadingDashboardFilters = useDashboardContext(
        (c) => c.isLoadingDashboardFilters,
    );
    const isFetchingDashboardFilters = useDashboardContext(
        (c) => c.isFetchingDashboardFilters,
    );

    const haveFiltersChanged = useDashboardContext(
        (c) =>
            c.haveFiltersChanged ||
            c.dashboardTemporaryFilters.dimensions.length > 0 ||
            c.dashboardTemporaryFilters.metrics.length > 0,
    );

    const setHaveFiltersChanged = useDashboardContext(
        (c) => c.setHaveFiltersChanged,
    );

    const isPopoverOpen = openPopoverId === popoverId;

    const [isSubPopoverOpen, { close: closeSubPopover, open: openSubPopover }] =
        useDisclosure();

    const handleClose = useCallback(() => {
        if (isPopoverOpen) onPopoverClose();
        closeSubPopover();
    }, [isPopoverOpen, onPopoverClose, closeSubPopover]);

    const handleSaveChanges = useCallback(
        (newRule: DashboardFilterRule) => {
            onSave(newRule);
            handleClose();
        },
        [onSave, handleClose],
    );

    const showResetFiltersButton = !isEditMode && haveFiltersChanged;
    const hasAttachedButton = showResetFiltersButton || isEditMode;

    const tooltipLabel =
        unsavedFiltersTooltip === undefined ? (
            <Text fz="xs"> <ShuziBiText i18nKey="lightdash:ui_only_filters_added_in_637bbd66" />{' '}
                <Text span fz="xs" fw={600}> <ShuziBiText i18nKey="lightdash:ui_edit_e7a2f572" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_mode_will_be_saved_850445f0" /> </Text>
        ) : unsavedFiltersTooltip === null ? null : (
            <Text fz="xs">{unsavedFiltersTooltip}</Text>
        );

    if (isAddFilterDisabled && !isEditMode) {
        if (showResetFiltersButton)
            return (
                <Tooltip label={getUiString('filters.resetAll')}>
                    <Button
                        data-dashboard-filter-control
                        aria-label={getUiString('filters.resetAll')}
                        size="xs"
                        variant="default"
                        color="gray"
                        onClick={() => {
                            setHaveFiltersChanged(false);
                            onResetDashboardFilters();
                        }}
                        styles={{
                            root: {
                                borderRadius: '100px',
                                borderStyle: 'dashed',
                            },
                        }}
                    >
                        <MantineIcon icon={IconRotate2} />
                    </Button>
                </Tooltip>
            );
        return null;
    }

    return (
        <Group gap={0} wrap="nowrap" data-filter-actions>
            <Popover
                position="bottom-start"
                trapFocus
                opened={isPopoverOpen}
                closeOnEscape={!isSubPopoverOpen}
                closeOnClickOutside={!isSubPopoverOpen}
                onClose={handleClose}
                onDismiss={!isSubPopoverOpen ? handleClose : undefined}
                disabled={disabled}
                transitionProps={{ transition: 'pop-top-left' }}
                withArrow
                offset={1}
                arrowOffset={14}
                classNames={{ dropdown: dropdownClassName }}
            >
                <Popover.Target>
                    <Tooltip
                        disabled={
                            isPopoverOpen || isEditMode || tooltipLabel === null
                        }
                        position="top-start"
                        offset={0}
                        arrowOffset={16}
                        label={tooltipLabel}
                    >
                        <Button
                            data-dashboard-filter-control
                            className={triggerClassName}
                            size="xs"
                            variant="default"
                            radius={100}
                            disabled={disabled}
                            loading={
                                isLoadingDashboardFilters ||
                                isFetchingDashboardFilters
                            }
                            styles={{
                                root: {
                                    borderStyle: 'dashed',
                                    ...(hasAttachedButton
                                        ? {
                                              borderRightWidth: '0px',
                                              borderTopRightRadius: '0px',
                                              borderBottomRightRadius: '0px',
                                          }
                                        : {}),
                                },
                            }}
                            onClick={() =>
                                isPopoverOpen
                                    ? handleClose()
                                    : onPopoverOpen(popoverId)
                            }
                        >
                            {getUiString('filters.addFilter')}
                        </Button>
                    </Tooltip>
                </Popover.Target>

                <Popover.Dropdown>
                    {dashboardTiles && (
                        <FilterConfiguration
                            isCreatingNew={true}
                            isEditMode={isEditMode}
                            activeTabUuid={activeTabUuid}
                            fields={[
                                ...(allFilterableFields || []),
                                ...(isMetricFiltersEnabled
                                    ? (allFilterableMetrics ?? [])
                                    : []),
                            ]}
                            tiles={dashboardTiles}
                            tabs={dashboardTabs}
                            availableTileFilters={
                                filterableFieldsByTileUuid ?? {}
                            }
                            onSave={handleSaveChanges}
                            popoverProps={{
                                onOpen: openSubPopover,
                                onClose: closeSubPopover,
                            }}
                        />
                    )}
                </Popover.Dropdown>
            </Popover>

            {isEditMode && (
                <>
                    <Divider orientation="vertical" />

                    <Tooltip
                        label={
                            isAddFilterDisabled
                                ? 'Hidden from viewers. Click to show.'
                                : 'Visible to viewers. Click to hide.'
                        }
                    >
                        <Button
                            aria-label={shuziBiTranslate("lightdash:ui_toggle_filter_visibility_for_viewers_2afe23b3")}
                            size="xs"
                            variant="default"
                            color="gray"
                            onClick={() =>
                                setIsAddFilterDisabled(!isAddFilterDisabled)
                            }
                            styles={{
                                root: {
                                    borderLeft: '0px',
                                    borderStartStartRadius: '0px',
                                    borderEndStartRadius: '0px',
                                    borderStartEndRadius: '100px',
                                    borderEndEndRadius: '100px',
                                    borderStyle: 'dashed',
                                },
                            }}
                        >
                            <MantineIcon
                                icon={
                                    isAddFilterDisabled ? IconEyeOff : IconEye
                                }
                            />
                        </Button>
                    </Tooltip>
                </>
            )}

            {showResetFiltersButton && (
                <>
                    <Divider orientation="vertical" />

                    <Tooltip label={shuziBiTranslate("lightdash:native_filters_resetAll")}>
                        <Button
                            aria-label={shuziBiTranslate("lightdash:native_filters_resetAll")}
                            size="xs"
                            variant="default"
                            color="gray"
                            onClick={() => {
                                setHaveFiltersChanged(false);
                                onResetDashboardFilters();
                            }}
                            styles={{
                                root: {
                                    borderLeft: '0px',
                                    borderStartStartRadius: '0px',
                                    borderEndStartRadius: '0px',
                                    borderStartEndRadius: '100px',
                                    borderEndEndRadius: '100px',
                                    borderStyle: 'dashed',
                                },
                            }}
                        >
                            <MantineIcon icon={IconRotate2} />
                        </Button>
                    </Tooltip>
                </>
            )}
        </Group>
    );
};

export default AddFilterButton;
