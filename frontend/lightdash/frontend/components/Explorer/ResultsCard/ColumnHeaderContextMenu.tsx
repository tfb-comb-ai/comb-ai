// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DimensionType,
    getItemId,
    getItemLabelWithoutTableName,
    getItemMap,
    isAggregateMetricType,
    isCustomDimension,
    isCustomSqlDimension,
    isDimension,
    isField,
    isFilterableField,
    isMetric,
    isMetricWithDateValue,
    isNumericItem,
    isPeriodOverPeriodAdditionalMetric,
    isTableCalculation,
    isTimeBasedDimension,
    type SortField,
    type TableCalculation,
    type MergeTableCalculation,
} from '@lightdash/common';
import { ActionIcon, Box, Group, Menu, Text } from '@mantine/core';
import {
    IconCopy,
    IconDots,
    IconFilter,
    IconMinus,
    IconPencil,
    IconTimelineEvent,
    IconTrash,
} from '@tabler/icons-react';
import { useMemo, useState, type FC } from 'react';
import {
    explorerActions,
    selectAdditionalMetrics,
    selectSavedChart,
    selectTableCalculations,
    selectTableName,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import {
    DeleteMergeTableCalculationModal,
    MergeTableCalculationModal,
} from '../../../features/mergeQuery/components/MergeTableCalculationModal';
import { useMergeSafe } from '../../../features/mergeQuery/context/useMerge';
import {
    DeleteTableCalculationModal,
    UpdateTableCalculationModal,
} from '../../../features/tableCalculation';
import { useExplore } from '../../../hooks/useExplore';
import { useFilters } from '../../../hooks/useFilters';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useCannotAuthorCustomSql } from '../../../hooks/user/useCannotAuthorCustomSql';
import useTracking from '../../../providers/Tracking/useTracking';
import { EventName } from '../../../types/Events';
import { SortDirection } from '../../../utils/sortUtils';
import { BetaBadge } from '../../common/BetaBadge';
import MantineIcon from '../../common/MantineIcon';
import { type HeaderProps, type TableColumn } from '../../common/Table/types';
import ColumnHeaderSortMenuOptions from './ColumnHeaderSortMenuOptions';
import FormatMenuOptions from './FormatMenuOptions';
import QuickCalculationMenuOptions from './QuickCalculations';

interface ContextMenuProps extends HeaderProps {
    onToggleCalculationEditModal: (value: boolean) => void;
    onToggleCalculationDeleteModal: (value: boolean) => void;
    onQuickCalculationCreated: (tableCalculation: TableCalculation) => void;
    mergeTableCalculation?: MergeTableCalculation;
}

const ContextMenu: FC<ContextMenuProps> = ({
    header,
    onToggleCalculationEditModal,
    onToggleCalculationDeleteModal,
    onQuickCalculationCreated,
    mergeTableCalculation,
}) => {
    const { addFilter } = useFilters();
    const { track } = useTracking();

    const meta = header.column.columnDef.meta;
    const item = meta?.item;
    const sort = meta?.sort?.sort;

    const additionalMetrics = useExplorerSelector(selectAdditionalMetrics);
    const tableCalculations = useExplorerSelector(selectTableCalculations);
    const tableName = useExplorerSelector(selectTableName);
    const dispatch = useExplorerDispatch();
    const projectUuid = useProjectUuid();
    const cannotAuthorCustomSql = useCannotAuthorCustomSql(projectUuid);
    const savedChart = useExplorerSelector(selectSavedChart);


    const { data: exploreData } = useExplore(tableName, {
        refetchOnMount: false,
    });

    const itemsMap = useMemo(() => {
        if (exploreData) {
            return getItemMap(
                exploreData,
                additionalMetrics,
                tableCalculations,
            );
        }
        return undefined;
    }, [exploreData, additionalMetrics, tableCalculations]);

    const additionalMetric = useMemo(
        () =>
            !!additionalMetrics &&
            !!item &&
            additionalMetrics.find((am) => getItemId(am) === getItemId(item)),
        [additionalMetrics, item],
    );

    const isItemAdditionalMetric = !!additionalMetric;
    const isPopAdditionalMetric =
        isPeriodOverPeriodAdditionalMetric(additionalMetric);

    const sortSelectedDirection = sort
        ? sort.descending
            ? SortDirection.DESC
            : SortDirection.ASC
        : undefined;
    const onSortSelect = (direction: SortDirection) => {
        if (!item) return;
        const newSort: SortField = {
            fieldId: getItemId(item),
            descending: direction === SortDirection.DESC,
        };
        dispatch(explorerActions.setSortFields([newSort]));
    };

    if (item && mergeTableCalculation) {
        return (
            <>
                <Menu.Item
                    leftSection={<MantineIcon icon={IconPencil} />}
                    onClick={() => onToggleCalculationEditModal(true)}
                > <ShuziBiText i18nKey="lightdash:ui_edit_calculation_ad092526" /> </Menu.Item>
                <Menu.Divider />
                <ColumnHeaderSortMenuOptions
                    item={item}
                    selectedDirection={sortSelectedDirection}
                    onSelect={onSortSelect}
                />
                <Menu.Divider />
                <Menu.Item
                    leftSection={<MantineIcon icon={IconTrash} />}
                    color="red"
                    onClick={() => onToggleCalculationDeleteModal(true)}
                > <ShuziBiText i18nKey="lightdash:ui_remove_6f2c1806" /> </Menu.Item>
            </>
        );
    }

    if (item && isField(item)) {
        const itemFieldId = getItemId(item);
        return (
            <>
                {isMetric(item) && !isPopAdditionalMetric ? (
                    <>
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconTimelineEvent} />
                            }
                            rightSection={
                                <Box ml="sm">
                                    <BetaBadge tooltipLabel="" />
                                </Box>
                            }
                            onClick={() => {
                                dispatch(
                                    explorerActions.togglePeriodOverPeriodComparisonModal(
                                        {
                                            metric: item,
                                            itemsMap: itemsMap,
                                        },
                                    ),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_add_period_comparison_bd02c393" /> </Menu.Item>

                        {!isItemAdditionalMetric &&
                        isAggregateMetricType(item.type) ? (
                            <Menu.Item
                                leftSection={<MantineIcon icon={IconCopy} />}
                                onClick={() => {
                                    track({
                                        name: EventName.ADD_CUSTOM_METRIC_CLICKED,
                                    });
                                    dispatch(
                                        explorerActions.toggleAdditionalMetricModal(
                                            {
                                                type: item.type,
                                                item,
                                                isEditing: false,
                                            },
                                        ),
                                    );
                                }}
                            > <ShuziBiText i18nKey="lightdash:ui_create_custom_metric_7f2984e5" /> </Menu.Item>
                        ) : null}

                        <Menu.Divider />
                    </>
                ) : null}

                {isFilterableField(item) && !isPopAdditionalMetric && (
                    <>
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconFilter} />}
                            onClick={() => {
                                track({ name: EventName.ADD_FILTER_CLICKED });
                                addFilter(item, undefined);
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_filter_by_8e3baa82" />{' '}
                            <Text span>
                                "{getItemLabelWithoutTableName(item)}"
                            </Text>
                        </Menu.Item>

                        <Menu.Divider />
                    </>
                )}

                {!isPopAdditionalMetric && (
                    <>
                        <ColumnHeaderSortMenuOptions
                            item={item}
                            selectedDirection={sortSelectedDirection}
                            onSelect={onSortSelect}
                        />
                        <Menu.Divider />
                    </>
                )}

                {isTimeBasedDimension(item) ||
                (isDimension(item) && item.type === DimensionType.NUMBER) ? (
                    <>
                        <FormatMenuOptions item={item} />
                        <Menu.Divider />
                    </>
                ) : null}

                {isMetric(item) && !isPopAdditionalMetric && (
                    <>
                        {!isItemAdditionalMetric &&
                            (isNumericItem(item) ||
                                isMetricWithDateValue(item, itemsMap)) && (
                                <>
                                    <FormatMenuOptions item={item} />
                                    <Menu.Divider />
                                </>
                            )}

                        <QuickCalculationMenuOptions
                            item={item}
                            onCalculationCreated={onQuickCalculationCreated}
                        />
                        <Menu.Divider />
                    </>
                )}

                {isItemAdditionalMetric && !isPopAdditionalMetric ? (
                    <Menu.Item
                        leftSection={<MantineIcon icon={IconPencil} />}
                        onClick={() => {
                            dispatch(
                                explorerActions.toggleAdditionalMetricModal({
                                    item: additionalMetric,
                                    type: additionalMetric.type,
                                    isEditing: true,
                                }),
                            );
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_edit_custom_metric_3ad0f6e2" /> </Menu.Item>
                ) : null}

                {isItemAdditionalMetric && !isPopAdditionalMetric ? (
                    <>
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconMinus} />}
                            onClick={() => {
                                dispatch(
                                    explorerActions.toggleMetric(itemFieldId),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_remove_6f2c1806" /> </Menu.Item>

                        <Menu.Item
                            leftSection={<MantineIcon icon={IconTrash} />}
                            color="red"
                            onClick={() => {
                                dispatch(
                                    explorerActions.removeAdditionalMetric(
                                        itemFieldId,
                                    ),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_delete_custom_metric_4c1aad15" /> </Menu.Item>
                    </>
                ) : (
                    <Menu.Item
                        leftSection={<MantineIcon icon={IconTrash} />}
                        color="red"
                        onClick={() => {
                            dispatch(explorerActions.removeField(itemFieldId));
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_remove_6f2c1806" /> </Menu.Item>
                )}
            </>
        );
    } else if (meta?.isInvalidItem) {
        return (
            <>
                <Menu.Item
                    leftSection={<MantineIcon icon={IconTrash} />}
                    color="red"
                    onClick={() => {
                        dispatch(explorerActions.removeField(header.column.id));
                    }}
                > <ShuziBiText i18nKey="lightdash:ui_remove_6f2c1806" /> </Menu.Item>
            </>
        );
    } else if (item && isCustomDimension(item)) {
        const hideSqlAuthoringActions =
            isCustomSqlDimension(item) && cannotAuthorCustomSql;
        const hideRemove = hideSqlAuthoringActions && !!savedChart;
        return (
            <>
                {isFilterableField(item) && (
                    <>
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconFilter} />}
                            onClick={() => {
                                track({ name: EventName.ADD_FILTER_CLICKED });
                                addFilter(item, undefined);
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_filter_by_8e3baa82" />{' '}
                            <Text span fw={500}>
                                {getItemLabelWithoutTableName(item)}
                            </Text>
                        </Menu.Item>

                        <Menu.Divider />
                    </>
                )}

                {!hideSqlAuthoringActions && (
                    <>
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconPencil} />}
                            onClick={() => {
                                dispatch(
                                    explorerActions.toggleCustomDimensionModal({
                                        item,
                                        isEditing: true,
                                    }),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_edit_custom_dimension_6bdb4134" /> </Menu.Item>
                        <Menu.Divider />
                    </>
                )}

                <ColumnHeaderSortMenuOptions
                    item={item}
                    selectedDirection={sortSelectedDirection}
                    onSelect={onSortSelect}
                />

                {!hideRemove && (
                    <>
                        <Menu.Divider />

                        <Menu.Item
                            leftSection={<MantineIcon icon={IconMinus} />}
                            onClick={() => {
                                dispatch(
                                    explorerActions.toggleDimension(
                                        getItemId(item),
                                    ),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_remove_6f2c1806" /> </Menu.Item>

                        <Menu.Item
                            leftSection={<MantineIcon icon={IconTrash} />}
                            color="red"
                            onClick={() => {
                                dispatch(
                                    explorerActions.removeCustomDimension(
                                        getItemId(item),
                                    ),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_delete_custom_dimension_f9ae8b26" /> </Menu.Item>
                    </>
                )}
            </>
        );
    } else if (item && isTableCalculation(item)) {
        return (
            <>
                <Menu.Item
                    leftSection={<MantineIcon icon={IconFilter} />}
                    onClick={() => {
                        track({ name: EventName.ADD_FILTER_CLICKED });
                        addFilter(item, undefined);
                    }}
                > <ShuziBiText i18nKey="lightdash:ui_filter_by_8e3baa82" />{' '}
                    <Text span fw="semibold">
                        {getItemLabelWithoutTableName(item)}
                    </Text>
                </Menu.Item>

                <Menu.Divider />

                <Menu.Item
                    leftSection={<MantineIcon icon={IconPencil} />}
                    onClick={() => {
                        track({
                            name: EventName.EDIT_TABLE_CALCULATION_BUTTON_CLICKED,
                        });

                        onToggleCalculationEditModal(true);
                    }}
                > <ShuziBiText i18nKey="lightdash:ui_edit_calculation_ad092526" /> </Menu.Item>

                <Menu.Divider />

                <ColumnHeaderSortMenuOptions
                    item={item}
                    selectedDirection={sortSelectedDirection}
                    onSelect={onSortSelect}
                />

                <Menu.Divider />

                <Menu.Item
                    leftSection={<MantineIcon icon={IconTrash} />}
                    color="red"
                    onClick={() => {
                        track({
                            name: EventName.DELETE_TABLE_CALCULATION_BUTTON_CLICKED,
                        });

                        onToggleCalculationDeleteModal(true);
                    }}
                > <ShuziBiText i18nKey="lightdash:ui_remove_6f2c1806" /> </Menu.Item>
            </>
        );
    } else {
        return null;
    }
};

const ColumnHeaderContextMenu: FC<HeaderProps> = ({ header }) => {
const shuziBiLocale = shuziBiUseLocale();

    const [showUpdate, setShowUpdate] = useState(false);
    const [showDelete, setShowDelete] = useState(false);
    const [quickCalcToEdit, setQuickCalcToEdit] =
        useState<TableCalculation | null>(null);

    const meta = header.column.columnDef.meta as TableColumn['meta'];
    const item = meta?.item;
    const merge = useMergeSafe();
    const mergeTableCalculation = useMemo(() => {
        if (!item || !merge?.mergeResults) return undefined;
        const origin = merge.mergeResults.fieldOrigins[getItemId(item)];
        if (origin?.kind !== 'tableCalculation') return undefined;
        return merge.tableCalculations.find(
            (calculation) => calculation.name === item.name,
        );
    }, [item, merge]);

    if (meta && (meta.item || meta.isInvalidItem === true)) {
        return (
            <div
                onClick={(e) => {
                    e.stopPropagation();
                }}
            >
                <Group gap="two" wrap="nowrap">
                    <Menu withArrow>
                        <Menu.Target>
                            <ActionIcon
                                size="xs"
                                variant="light"
                                bg="transparent"
                                aria-label={shuziBiTranslate("lightdash:ui_context_menu_d7dad244")}
                            >
                                <MantineIcon icon={IconDots} />
                            </ActionIcon>
                        </Menu.Target>

                        <Menu.Dropdown>
                            <ContextMenu
                                header={header}
                                onToggleCalculationEditModal={setShowUpdate}
                                onToggleCalculationDeleteModal={setShowDelete}
                                onQuickCalculationCreated={setQuickCalcToEdit}
                                mergeTableCalculation={mergeTableCalculation}
                            />
                        </Menu.Dropdown>
                    </Menu>
                </Group>

                {showUpdate &&
                    (mergeTableCalculation ? (
                        <MergeTableCalculationModal
                            opened
                            tableCalculation={mergeTableCalculation}
                            onClose={() => setShowUpdate(false)}
                        />
                    ) : (
                        <UpdateTableCalculationModal
                            opened
                            tableCalculation={item as TableCalculation}
                            onClose={() => setShowUpdate(false)}
                        />
                    ))}

                {showDelete &&
                    (mergeTableCalculation ? (
                        <DeleteMergeTableCalculationModal
                            tableCalculation={mergeTableCalculation}
                            onClose={() => setShowDelete(false)}
                        />
                    ) : (
                        <DeleteTableCalculationModal
                            tableCalculation={item as TableCalculation}
                            onClose={() => setShowDelete(false)}
                        />
                    ))}

                {quickCalcToEdit && (
                    <UpdateTableCalculationModal
                        opened
                        tableCalculation={quickCalcToEdit}
                        onClose={() => setQuickCalcToEdit(null)}
                    />
                )}
            </div>
        );
    } else {
        return null;
    }
};

export default ColumnHeaderContextMenu;
