// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { MetricBadge } from "@/lightdash/adapter/metric-badge"; // SHUZI-PATCH
import {
    DimensionType,
    FeatureFlags,
    getItemId,
    isAdditionalMetric,
    isCompiledMetric,
    isCustomDimension,
    isCustomSqlDimension,
    isDimension,
    isField,
    isFilterableField,
    isItemTimezoneAffected,
    isTimeInterval,
    MetricType,
    timeFrameConfigs,
    type AdditionalMetric,
    type Dimension,
    type FilterableField,
    type Item,
} from '@lightdash/common';
import {
    ActionIcon,
    Badge,
    Group,
    Highlight,
    NavLink,
    Popover,
    Text,
    HoverCard,
    Tooltip,
} from '@mantine/core';
import {
    IconAlertTriangle,
    IconCalendarPin,
    IconClockPin,
    IconFilter,
    IconHierarchyOff,
    IconInfoCircle,
    IconTrash,
} from '@tabler/icons-react';
import { memo, useCallback, useMemo, useState, type FC } from 'react';
import { useToggle } from 'react-use';
import {
    explorerActions,
    selectIsFieldActive,
    selectIsFieldFiltered,
    selectTableName,
    useExplorerDispatch,
    useExplorerSelector,
    type ExplorerStoreState,
} from '../../../../../features/explorer/store';
import { useExplore } from '../../../../../hooks/useExplore';
import { useAddFilter } from '../../../../../hooks/useFilters';
import { useServerFeatureFlag } from '../../../../../hooks/useServerOrClientFeatureFlag';
import useTracking from '../../../../../providers/Tracking/useTracking';
import { EventName } from '../../../../../types/Events';
import {
    getFieldColor,
    getFieldColors,
} from '../../../../../utils/fieldColors';
import FieldIcon from '../../../../common/Filters/FieldIcon';
import MantineIcon from '../../../../common/MantineIcon';
import { useCustomMetricSourceId } from '../../CustomMetricSourceContext';
import { useCustomMetricDelete } from '../../useCustomMetricDelete';
import { ItemDetailPreview } from '../ItemDetailPreview';
import previewClasses from '../ItemDetailPreview.module.css';
import { ITEM_DETAIL_PREVIEW_TRANSITION_PROPS } from '../itemDetailPreviewTransition';
import { MAX_GROUP_DEPTH } from './constants';
import CustomMetricQuickCreate from './CustomMetricQuickCreate';
import styles from './TreeSingleNode.module.css';
import TreeSingleNodeActions from './TreeSingleNodeActions';
import { type Node } from './types';
import useTableTree from './useTableTree';

const NavItemIcon = ({
    isMissing,
    item,
}: {
    isMissing?: boolean;
    item: Item | AdditionalMetric;
}) => {
    const { data: tzSupportFlag } = useServerFeatureFlag(
        FeatureFlags.EnableTimezoneSupport,
    );
    const tzSupportEnabled = tzSupportFlag?.enabled ?? false;

    const tzAffordance = useMemo(() => {
        if (isMissing || !tzSupportEnabled || !isField(item)) return null;
        const isDate = item.type === DimensionType.DATE;
        const isTimestamp = item.type === DimensionType.TIMESTAMP;
        if (!isDate && !isTimestamp) return null;

        if (isItemTimezoneAffected(item)) {
            return {
                pinIcon: null,
                tooltip: isDate
                    ? "Calendar date, shifts with the chart's timezone"
                    : "Timestamp, shifts with the chart's timezone",
            };
        }

        return isDate
            ? {
                  pinIcon: IconCalendarPin,
                  tooltip:
                      "Calendar date, not affected by the chart's timezone",
              }
            : {
                  pinIcon: IconClockPin,
                  tooltip:
                      "Timestamp shown as stored, not affected by the chart's timezone",
              };
    }, [isMissing, tzSupportEnabled, item]);

    if (isMissing) {
        return <MantineIcon icon={IconAlertTriangle} color="ldGray.7" />;
    }
    if (tzAffordance) {
        return (
            <Tooltip maw={300} label={tzAffordance.tooltip}>
                {tzAffordance.pinIcon ? (
                    <MantineIcon
                        icon={tzAffordance.pinIcon}
                        color={getFieldColor(item)}
                        size="md"
                    />
                ) : (
                    <FieldIcon
                        item={item}
                        color={getFieldColor(item)}
                        size="md"
                    />
                )}
            </Tooltip>
        );
    }
    return <FieldIcon item={item} color={getFieldColor(item)} size="md" />;
};

NavItemIcon.displayName = 'NavItemIcon';






const renderAggregatedSql = (sql: string, type: MetricType): string => {
    switch (type) {
        case MetricType.AVERAGE:
            return `AVG(${sql})`;
        case MetricType.COUNT:
            return `COUNT(${sql})`;
        case MetricType.COUNT_DISTINCT:
            return `COUNT(DISTINCT ${sql})`;
        case MetricType.MAX:
            return `MAX(${sql})`;
        case MetricType.MIN:
            return `MIN(${sql})`;
        case MetricType.SUM:
            return `SUM(${sql})`;
        default:
            return sql;
    }
};

type Props = {
    node: Node;
};

const TreeSingleNodeComponent: FC<Props> = ({ node }) => {
const shuziBiLocale = shuziBiUseLocale();

    const itemsMap = useTableTree((context) => {
        return context.itemsMap;
    });
    const isSearching = useTableTree((context) => context.isSearching);
    const searchResults = useTableTree((context) => context.searchResults);
    const searchQuery = useTableTree((context) => context.searchQuery);
    const missingCustomMetrics = useTableTree(
        (context) => context.missingCustomMetrics,
    );
    const dashboardMetricIds = useTableTree(
        (context) => context.dashboardMetricIds,
    );
    const itemsAlerts = useTableTree((context) => context.itemsAlerts);
    const missingCustomDimensions = useTableTree(
        (context) => context.missingCustomDimensions,
    );
    const onItemClick = useTableTree((context) => context.onItemClick);
    const isVirtualized = useTableTree((context) => context.isVirtualized);
    const depth = useTableTree((context) => context.depth);
    const { track } = useTracking();

    const addFilter = useAddFilter();

    const dispatch = useExplorerDispatch();
    const customMetricSourceId = useCustomMetricSourceId();

    const [isHover, toggleHover] = useToggle(false);
    const [isMenuOpen, toggleMenu] = useToggle(false);
    const [quickCreateType, setQuickCreateType] = useState<MetricType | null>(
        null,
    );

    const isVisible = !isSearching || searchResults.includes(node.key);

    const item = itemsMap[node.key];

    const fieldId = useMemo(() => getItemId(item), [item]);

    const selectIsFiltered = useMemo(
        () => (state: ExplorerStoreState) =>
            selectIsFieldFiltered(state, fieldId),
        [fieldId],
    );
    const selectIsActive = useMemo(
        () => (state: ExplorerStoreState) =>
            selectIsFieldActive(state, fieldId),
        [fieldId],
    );

    const isFieldFiltered = useExplorerSelector(
        selectIsFiltered,
        (a, b) => a === b,
    );
    const isSelected = useExplorerSelector(selectIsActive, (a, b) => a === b);





    const activeTableName = useExplorerSelector(selectTableName);
    const { data: exploreData } = useExplore(activeTableName);

    const metricInfo = useMemo(() => {
        if (isCompiledMetric(item)) {
            return {
                type: item.type,
                sql: item.sql,
                compiledSql: item.compiledSql,
                filters: item.filters,
                table: item.table,
                name: item.name,
            };
        }
        if (isAdditionalMetric(item)) {
            const baseDimensionCandidate =
                item.baseDimensionName && exploreData
                    ? exploreData.tables[item.table]?.dimensions[
                          item.baseDimensionName
                      ]
                    : undefined;
            const baseDimension: Dimension | undefined =
                baseDimensionCandidate && isDimension(baseDimensionCandidate)
                    ? baseDimensionCandidate
                    : undefined;
            const baseMetric = item.baseMetricName
                ? exploreData?.tables[item.table]?.metrics[item.baseMetricName]
                : undefined;
            const baseSql = item.sql ?? '';
            return {
                type: item.type,
                sql: baseSql,
                compiledSql: renderAggregatedSql(baseSql, item.type),
                filters: item.filters,
                table: item.table,
                name: item.name,
                baseDimension,
                baseMetric,
            };
        }
        return undefined;
    }, [item, exploreData]);

    const description =
        isField(item) || isAdditionalMetric(item)
            ? item.description
            : undefined;

    const isMissing =
        (isAdditionalMetric(item) &&
            missingCustomMetrics &&
            missingCustomMetrics.includes(item)) ||
        (isCustomDimension(item) &&
            missingCustomDimensions &&
            missingCustomDimensions.includes(item));

    const isHoverCardDisabled = useMemo(() => {

        if (
            (isCompiledMetric(item) || isAdditionalMetric(item)) &&
            (!!metricInfo || !!description)
        ) {
            return false;
        }

        if (!description && !isMissing) return true;

        return false;
    }, [description, isMissing, item, metricInfo]);


    const isRegistryMetric =
        isAdditionalMetric(item) &&
        (dashboardMetricIds?.has(getItemId(item)) ?? false);


    const isDashboardMetric =
        isRegistryMetric ||
        (dashboardMetricIds !== undefined && isAdditionalMetric(item));

    const itemColors = getFieldColors(item);
    const alerts = itemsAlerts?.[getItemId(item)];
    const isFiltered = isField(item) && isFieldFiltered;
    const showFilterAction =
        (isFiltered || isHover) &&
        !isAdditionalMetric(item) &&
        isFilterableField(item);
    const { showDeleteAction, handleDeleteClick } = useCustomMetricDelete({
        item,
        fieldId,
        isHover: isHover && !isRegistryMetric,
    });

    const timeIntervalLabel =
        isDimension(item) &&
        item.timeInterval &&
        isTimeInterval(item.timeInterval)
            ? (item.timeIntervalLabel ??
              timeFrameConfigs[item.timeInterval].getLabel())
            : undefined;

    const label =
        isField(item) || isAdditionalMetric(item)
            ? timeIntervalLabel || item.label || item.name
            : item.name;

    const handleFilterClick = useCallback(
        (e: React.MouseEvent<HTMLButtonElement>) => {
            track({ name: EventName.ADD_FILTER_CLICKED });
            if (!isFiltered) addFilter(item as FilterableField, undefined);
            e.stopPropagation();
        },
        [isFiltered, addFilter, item, track],
    );
    const handleClick = useCallback(() => {
        onItemClick(node.key, item);
    }, [onItemClick, node.key, item]);
    const handleMouseEnter = useCallback(
        () => toggleHover(true),
        [toggleHover],
    );
    const handleMouseLeave = useCallback(
        () => toggleHover(false),
        [toggleHover],
    );
    const handleDropdownClick = useCallback(




        (e: React.MouseEvent) => e.stopPropagation(),
        [],
    );

    const onOpenDescriptionView = useCallback(() => {
        toggleHover(false);
        dispatch(
            explorerActions.openItemDetail({
                itemType: 'field',
                label,
                description,
                fieldItem: item,
            }),
        );
    }, [toggleHover, dispatch, item, label, description]);

    const onToggleMenu = useCallback(
        (opened: boolean) => {
            toggleHover(false);
            toggleMenu(opened);
        },
        [toggleHover, toggleMenu],
    );

    const quickCreateItem =
        isDimension(item) || isCustomSqlDimension(item) ? item : null;
    const openQuickCreate = useCallback(
        (type: MetricType) => {
            toggleHover(false);
            if (customMetricSourceId && quickCreateItem) {
                dispatch(
                    explorerActions.toggleAdditionalMetricModal({
                        type,
                        item: quickCreateItem,
                        isEditing: false,
                        mergeSourceId: customMetricSourceId,
                    }),
                );
            } else {
                setQuickCreateType(type);
            }
        },
        [customMetricSourceId, dispatch, quickCreateItem, toggleHover],
    );
    const closeQuickCreate = useCallback(() => setQuickCreateType(null), []);

    const icon = useMemo(
        () => <NavItemIcon isMissing={isMissing} item={item} />,
        [isMissing, item],
    );

    const renderAlerts = useMemo(() => {
        const alertTypes = [
            { type: 'infos', alertIcon: IconInfoCircle, color: 'blue.6' },
            {
                type: 'warnings',
                alertIcon: IconAlertTriangle,
                color: 'yellow.9',
            },
            { type: 'errors', alertIcon: IconAlertTriangle, color: 'red.6' },
        ];

        return alertTypes.flatMap(({ type, alertIcon, color }) => {
            const messages = alerts?.[type as keyof typeof alerts];
            if (!messages || messages.length === 0) return [];

            return (
                <Tooltip
                    key={type}
                    maw={300}
                    label={messages.map((m) => m.message).join('\n')}
                >
                    <MantineIcon
                        icon={alertIcon}
                        color={color}
                        className={styles.nodeIcon}
                    />
                </Tooltip>
            );
        });
    }, [alerts]);

    const isTruncated = useMemo(() => {
        if (!isField(item)) return false;
        const groups = item.groups ?? [];
        return groups.length > MAX_GROUP_DEPTH;
    }, [item]);

    const truncatedActualDepth = useMemo(() => {
        if (!isField(item)) return 0;
        return (item.groups ?? []).length;
    }, [item]);



    const pl = useMemo(() => {
        if (isVirtualized) {

            return `${12 + (depth ?? 0) * 20}px`;
        }
        return undefined;
    }, [depth, isVirtualized]);

    if (!item || !isVisible) return null;

    const isQuickCreateOpen = quickCreateType !== null && !!quickCreateItem;

    return (
        <Popover
            opened={isQuickCreateOpen}
            onDismiss={closeQuickCreate}
            position="right-start"
            offset={4}
            width={320}
            withArrow
            withinPortal
            trapFocus
            returnFocus
        >
            <Popover.Target>
                <NavLink
                    component="div"
                    noWrap
                    data-selected={isSelected || undefined}
                    data-quick-create={isQuickCreateOpen || undefined}





                    data-tour-anchor={
                        isField(item)
                            ? isDimension(item)
                                ? 'explore-dimension'
                                : 'explore-metric'
                            : undefined
                    }
                    className={styles.root}
                    style={
                        {
                            '--tree-node-bg': itemColors.bg,
                            '--tree-node-hover-bg': itemColors.bgHover,
                        } as React.CSSProperties
                    }
                    leftSection={icon}
                    onClick={handleClick}
                    onMouseEnter={handleMouseEnter}
                    onMouseLeave={handleMouseLeave}
                    pl={pl}
                    label={
                        <Group wrap="nowrap" gap="xs">
                            <HoverCard
                                openDelay={300}
                                keepMounted={false}
                                withArrow
                                disabled={isHoverCardDisabled}
                                position="right"








                                offset={isCustomDimension(item) ? 36 : 70}
                                transitionProps={
                                    ITEM_DETAIL_PREVIEW_TRANSITION_PROPS
                                }
                            >
                                <HoverCard.Target>
                                    <Text truncate fz="sm" flex={1}>
                                        <Highlight
                                            component="span"
                                            highlight={searchQuery || ''}
                                            inherit
                                        >
                                            {label}
                                        </Highlight>
                                    </Text>
                                </HoverCard.Target>
                                <HoverCard.Dropdown
                                    hidden={!isHover}
                                    p="md"
                                    miw={400}
                                    mah={500}




                                    maw={500}
                                    className={`${styles.detailPreviewDropdown} ${previewClasses.previewDropdown}`}
                                    onClick={handleDropdownClick}
                                >
                                    {isMissing ? (
                                        shuziBiTranslate("lightdash:template_a9a18b1dadea", {v0: String(item.table)})
                                    ) : (
                                        <ItemDetailPreview
                                            onViewDescription={
                                                onOpenDescriptionView
                                            }
                                            description={description}
                                            metricInfo={metricInfo}
                                        />
                                    )}
                                </HoverCard.Dropdown>
                            </HoverCard>
                            {isDashboardMetric && (
                                <Tooltip label={shuziBiTranslate("lightdash:ui_only_available_in_this_dashboard_2ada7b22")}>
                                    <Badge
                                        size="xs"
                                        radius="sm"
                                        px={4}
                                        flex="0 0 auto"
                                    >
                                        =
                                    </Badge>
                                </Tooltip>
                            )}
                            {renderAlerts}
                            <MetricBadge item={item} /> {/* SHUZI-PATCH */}
                            {isTruncated && (
                                <Tooltip
                                    maw={300}
                                    label={shuziBiTranslate("lightdash:template_9ab4558ff05b", {v0: String(truncatedActualDepth)})}
                                >
                                    <MantineIcon
                                        icon={IconHierarchyOff}
                                        color="dimmed"
                                        className={styles.nodeIcon}
                                    />
                                </Tooltip>
                            )}
                            {showFilterAction && (
                                <Tooltip
                                    label={
                                        isFiltered
                                            ? 'This field is filtered'
                                            : 'Click here to add filter'
                                    }
                                >
                                    <ActionIcon onClick={handleFilterClick}>
                                        <MantineIcon
                                            icon={IconFilter}
                                            className={styles.nodeIcon}
                                        />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                            {showDeleteAction && (
                                <Tooltip label={shuziBiTranslate("lightdash:ui_delete_custom_metric_4c1aad15")}>
                                    <ActionIcon onClick={handleDeleteClick}>
                                        <MantineIcon
                                            icon={IconTrash}
                                            className={styles.nodeIcon}
                                        />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                            {isField(item) && item.hidden ? (
                                <Tooltip label={shuziBiTranslate("lightdash:ui_this_field_has_been_hidden_in_the_dbt_project_it_s_recommend_to_remove_it_from_the_query_5ebf69f6")}>
                                    <MantineIcon
                                        icon={IconAlertTriangle}
                                        color="yellow.9"
                                        className={styles.nodeIcon}
                                    />
                                </Tooltip>
                            ) : null}
                        </Group>
                    }
                    rightSection={
                        <TreeSingleNodeActions
                            item={item}
                            isHovered={isHover}
                            isSelected={isSelected}
                            isOpened={isMenuOpen}
                            hasDescription={!!description}
                            basicActionsOnly={isRegistryMetric}
                            allowRegistryEdit={isRegistryMetric}
                            onViewDescription={onOpenDescriptionView}
                            onMenuChange={onToggleMenu}
                            onQuickCreateMetric={
                                quickCreateItem ? openQuickCreate : undefined
                            }
                        />
                    }
                    data-testid={`tree-single-node-${label}`}
                />
            </Popover.Target>
            <Popover.Dropdown p="sm" onClick={handleDropdownClick}>
                {isQuickCreateOpen && quickCreateItem && quickCreateType ? (
                    <CustomMetricQuickCreate
                        key={`${fieldId}-${quickCreateType}`}
                        item={quickCreateItem}
                        type={quickCreateType}
                        onClose={closeQuickCreate}
                    />
                ) : null}
            </Popover.Dropdown>
        </Popover>
    );
};

const TreeSingleNode = memo(TreeSingleNodeComponent);

TreeSingleNode.displayName = 'TreeSingleNode';

export default TreeSingleNode;
