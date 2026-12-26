// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, biTranslateSource as shuziBiTranslateSource, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DimensionType,
    FeatureFlags,
    friendlyName,
    getCustomDimensionWriteBackError,
    getCustomMetricType,
    getItemId,
    isAdditionalMetric,
    isAggregateMetricType,
    isCustomDimension,
    isCustomSqlDimension,
    isDimension,
    isFilterableField,
    isMetric,
    isNumericItem,
    isTimeBasedDimension,
    type MetricType,
    type AdditionalMetric,
    type CustomDimension,
    type Dimension,
    type FilterableField,
    type Metric,
} from '@lightdash/common';
import { Box, Menu, type MenuProps, ActionIcon, Tooltip } from '@mantine/core';
import {
    IconAdjustments,
    IconCode,
    IconCopy,
    IconDots,
    IconEdit,
    IconFilter,
    IconSparkles,
    IconTrash,
} from '@tabler/icons-react';
import { useMemo, type FC } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
    explorerActions,
    selectSavedChart,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../../../features/explorer/store';
import useToaster from '../../../../../hooks/toaster/useToaster';
import { useFilteredFields } from '../../../../../hooks/useFilters';
import { useProjectUuid } from '../../../../../hooks/useProjectUuid';
import { useCannotAuthorCustomSql } from '../../../../../hooks/user/useCannotAuthorCustomSql';
import { useServerFeatureFlag } from '../../../../../hooks/useServerOrClientFeatureFlag';
import useApp from '../../../../../providers/App/useApp';
import { useRequestRegistryMetricDelete } from '../../../../../providers/Explorer/useIsModalHosted';
import useTracking from '../../../../../providers/Tracking/useTracking';
import { EventName } from '../../../../../types/Events';
import MantineIcon from '../../../../common/MantineIcon';
import { useCustomMetricSourceId } from '../../CustomMetricSourceContext';

type Props = {
    item: Metric | Dimension | AdditionalMetric | CustomDimension;
    isHovered: boolean;
    isSelected: boolean;
    hasDescription: boolean;
    isOpened: MenuProps['opened'];
    onMenuChange: MenuProps['onChange'];
    onViewDescription: () => void;
    onAddFilter?: (field: FilterableField) => void;

    onQuickCreateMetric?: (type: MetricType) => void;
    basicActionsOnly?: boolean;

    allowRegistryEdit?: boolean;
};

const TreeSingleNodeActions: FC<Props> = ({
    item,
    isHovered,
    isSelected,
    isOpened,
    onMenuChange,
    hasDescription,
    onViewDescription,
    onAddFilter,
    onQuickCreateMetric,
    basicActionsOnly = false,
    allowRegistryEdit = false,
}) => {
const shuziBiLocale = shuziBiUseLocale();

const projectUuid = useProjectUuid();
    const cannotAuthorCustomSql = useCannotAuthorCustomSql(projectUuid);
    const savedChart = useExplorerSelector(selectSavedChart);
    const { user } = useApp();
    const { showToastSuccess } = useToaster();
    const { addFilter } = useFilteredFields();
    const { track } = useTracking();

    const dispatch = useExplorerDispatch();
    const customMetricSourceId = useCustomMetricSourceId();
    const customDimensionWriteBackError = isCustomDimension(item)
        ? getCustomDimensionWriteBackError(item)
        : null;
    const customMetrics = useMemo(() => {
        if (isCustomSqlDimension(item)) {
            return getCustomMetricType(item.dimensionType);
        }
        return isDimension(item) ? getCustomMetricType(item.type) : [];
    }, [item]);

    const requestRegistryMetricDelete = useRequestRegistryMetricDelete();

    const { data: customGroupBinsFlag } = useServerFeatureFlag(
        FeatureFlags.CustomGroupBins,
    );
    const isCustomGroupBinsEnabled = customGroupBinsFlag?.enabled ?? false;

    const duplicateCustomMetric = (customMetric: AdditionalMetric) => {
        const newDeepCopyItem = JSON.parse(JSON.stringify(customMetric));
        let newId = uuidv4();
        let newIdSubstring = newId.replace(/-/g, '').substring(0, 16);
        let currentName = newDeepCopyItem.name;
        const pattern = '_8id9_';
        const patternIndex = currentName.indexOf(pattern);
        if (patternIndex !== -1) {
            currentName =
                currentName.substring(0, patternIndex + pattern.length) +
                newIdSubstring;
        } else {
            currentName = currentName + pattern + newIdSubstring;
        }
        newDeepCopyItem.label = 'Copy ' + newDeepCopyItem.label;
        newDeepCopyItem.uuid = newId;
        newDeepCopyItem.name = currentName;
        dispatch(explorerActions.addAdditionalMetric(newDeepCopyItem));
    };
    const duplicateCustomDimension = (customDimension: CustomDimension) => {
        const newDeepCopyItem = JSON.parse(JSON.stringify(customDimension));
        let newIdSubstring = uuidv4().replace(/-/g, '').substring(0, 16);
        let currentId = newDeepCopyItem.id;
        const pattern = '_8id9_';
        const patternIndex = currentId.indexOf(pattern);
        if (patternIndex !== -1) {
            currentId =
                currentId.substring(0, patternIndex + pattern.length) +
                newIdSubstring;
        } else {
            currentId = currentId + pattern + newIdSubstring;
        }
        newDeepCopyItem.name = 'Copy ' + newDeepCopyItem.name;
        newDeepCopyItem.id = currentId;
        dispatch(explorerActions.addCustomDimension(newDeepCopyItem));
    };
    return isHovered || isSelected || isOpened ? (
        <Menu
            withArrow
            position="bottom-end"
            arrowOffset={12}
            offset={-4}
            opened={isOpened}
            onChange={onMenuChange}
        >
            <Menu.Dropdown>
                {!isAdditionalMetric(item) && isFilterableField(item) ? (
                    <Menu.Item
                        component="button"
                        leftSection={<MantineIcon icon={IconFilter} />}
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation();

                            track({
                                name: EventName.ADD_FILTER_CLICKED,
                            });
                            if (onAddFilter) {
                                onAddFilter(item);
                            } else {
                                addFilter(item, undefined);
                            }
                        }}
                    > <ShuziBiText i18nKey="lightdash:native_filters_addFilter" /> </Menu.Item>
                ) : null}

                {!basicActionsOnly &&
                isMetric(item) &&
                isAggregateMetricType(item.type) ? (
                    <Menu.Item
                        component="button"
                        leftSection={<MantineIcon icon={IconCopy} />}
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation();
                            track({
                                name: EventName.ADD_CUSTOM_METRIC_CLICKED,
                            });
                            dispatch(
                                explorerActions.toggleAdditionalMetricModal({
                                    type: item.type,
                                    item,
                                    isEditing: false,
                                    mergeSourceId: customMetricSourceId,
                                }),
                            );
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_create_custom_metric_7f2984e5" /> </Menu.Item>
                ) : null}

                {/* SHUZI-PATCH

 */}
                {!basicActionsOnly &&
                ((isMetric(item) && !isAdditionalMetric(item) && isNumericItem(item)) ||
                    (isDimension(item) &&
                        (isTimeBasedDimension(item) ||
                            item.type === DimensionType.NUMBER))) ? (
                    <Menu.Item
                        component="button"
                        leftSection={<MantineIcon icon={IconAdjustments} />}
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation();
                            dispatch(explorerActions.toggleFormatModal({ item }));
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_edit_format_6c8be23e" /> </Menu.Item>
                ) : null}

                {(!basicActionsOnly || allowRegistryEdit) &&
                isAdditionalMetric(item) ? (
                    <Menu.Item
                        component="button"
                        leftSection={<MantineIcon icon={IconEdit} />}
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation();
                            dispatch(
                                explorerActions.toggleAdditionalMetricModal({
                                    type: item.type,
                                    item,
                                    isEditing: true,
                                }),
                            );
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_edit_custom_metric_3ad0f6e2" /> </Menu.Item>
                ) : null}

                {allowRegistryEdit && isAdditionalMetric(item) ? (
                    <Menu.Item
                        component="button"
                        color="red"
                        leftSection={<MantineIcon icon={IconTrash} />}
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation();
                            requestRegistryMetricDelete?.(item);
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_delete_custom_metric_4c1aad15" /> </Menu.Item>
                ) : null}

                {!basicActionsOnly && isAdditionalMetric(item) ? (
                    <>
                        <Menu.Item
                            component="button"
                            leftSection={<MantineIcon icon={IconCopy} />}
                            onClick={(
                                e: React.MouseEvent<HTMLButtonElement>,
                            ) => {
                                e.stopPropagation();
                                duplicateCustomMetric(item);
                                track({
                                    name: EventName.ADD_CUSTOM_METRIC_CLICKED,
                                });
                                showToastSuccess({
                                    title: shuziBiTranslate("lightdash:ui_copy_of_custom_metric_added_successfully_cc474004"),
                                });
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_duplicate_custom_metric_5e02c946" /> </Menu.Item>


                        {item.baseDimensionName ? (
                            <Menu.Item
                                component="button"
                                leftSection={<MantineIcon icon={IconCode} />}
                                onClick={(
                                    e: React.MouseEvent<HTMLButtonElement>,
                                ) => {
                                    e.stopPropagation();
                                    if (
                                        projectUuid &&
                                        user.data?.organizationUuid
                                    ) {
                                        track({
                                            name: EventName.WRITE_BACK_FROM_CUSTOM_METRIC_CLICKED,
                                            properties: {
                                                userId: user.data.userUuid,
                                                projectId: projectUuid,
                                                organizationId:
                                                    user.data.organizationUuid,
                                                customMetricsCount: 1,
                                            },
                                        });
                                    }
                                    dispatch(
                                        explorerActions.toggleWriteBackModal({
                                            items: [item],
                                        }),
                                    );
                                }}
                            > <ShuziBiText i18nKey="lightdash:ui_write_back_to_project_d54fd817" /> </Menu.Item>
                        ) : null}

                        <Menu.Item
                            color="red"
                            key="custommetric"
                            component="button"
                            leftSection={<MantineIcon icon={IconTrash} />}
                            onClick={(
                                e: React.MouseEvent<HTMLButtonElement>,
                            ) => {
                                e.stopPropagation();

                                track({
                                    name: EventName.REMOVE_CUSTOM_METRIC_CLICKED,
                                });
                                dispatch(
                                    explorerActions.removeAdditionalMetric(
                                        getItemId(item),
                                    ),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_delete_custom_metric_4c1aad15" /> </Menu.Item>
                    </>
                ) : null}

                {hasDescription && (
                    <Menu.Item
                        component="button"
                        leftSection={<MantineIcon icon={IconDots} />}
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation();
                            onViewDescription();
                        }}
                    > <ShuziBiText i18nKey="lightdash:ui_view_description_929409f3" /> </Menu.Item>
                )}

                {!basicActionsOnly && isCustomDimension(item) && (
                    <>
                        {!(
                            isCustomSqlDimension(item) && cannotAuthorCustomSql
                        ) && (
                            <>
                                <Menu.Item
                                    component="button"
                                    leftSection={
                                        <MantineIcon icon={IconEdit} />
                                    }
                                    onClick={(
                                        e: React.MouseEvent<HTMLButtonElement>,
                                    ) => {
                                        e.stopPropagation();
                                        dispatch(
                                            explorerActions.toggleCustomDimensionModal(
                                                {
                                                    item,
                                                    isEditing: true,
                                                },
                                            ),
                                        );
                                    }}
                                > <ShuziBiText i18nKey="lightdash:ui_edit_custom_dimension_6bdb4134" /> </Menu.Item>
                                <Menu.Item
                                    component="button"
                                    leftSection={
                                        <MantineIcon icon={IconCopy} />
                                    }
                                    onClick={(
                                        e: React.MouseEvent<HTMLButtonElement>,
                                    ) => {
                                        e.stopPropagation();
                                        duplicateCustomDimension(item);
                                        track({
                                            name: EventName.ADD_CUSTOM_DIMENSION_CLICKED,
                                        });
                                        showToastSuccess({
                                            title: shuziBiTranslate("lightdash:ui_copy_of_custom_dimension_added_successfully_78db61ad"),
                                        });
                                    }}
                                > <ShuziBiText i18nKey="lightdash:ui_duplicate_custom_dimension_85a92d28" /> </Menu.Item>
                                {!cannotAuthorCustomSql && (
                                    <Tooltip
                                        label={customDimensionWriteBackError}
                                        disabled={
                                            !customDimensionWriteBackError
                                        }
                                    >
                                        <Box component="span">
                                            <Menu.Item
                                                component="button"
                                                disabled={
                                                    !!customDimensionWriteBackError
                                                }
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconCode}
                                                    />
                                                }
                                                onClick={(
                                                    e: React.MouseEvent<HTMLButtonElement>,
                                                ) => {
                                                    e.stopPropagation();
                                                    if (
                                                        customDimensionWriteBackError
                                                    )
                                                        return;
                                                    if (
                                                        projectUuid &&
                                                        user.data
                                                            ?.organizationUuid
                                                    ) {
                                                        track({
                                                            name: EventName.WRITE_BACK_FROM_CUSTOM_DIMENSION_CLICKED,
                                                            properties: {
                                                                userId: user
                                                                    .data
                                                                    .userUuid,
                                                                projectId:
                                                                    projectUuid,
                                                                organizationId:
                                                                    user.data
                                                                        .organizationUuid,
                                                                customDimensionsCount: 1,
                                                            },
                                                        });
                                                    }

                                                    dispatch(
                                                        explorerActions.toggleWriteBackModal(
                                                            {
                                                                items: [item],
                                                            },
                                                        ),
                                                    );
                                                }}
                                            > <ShuziBiText i18nKey="lightdash:ui_write_back_to_project_d54fd817" /> </Menu.Item>
                                        </Box>
                                    </Tooltip>
                                )}
                            </>
                        )}

                        {!(
                            isCustomSqlDimension(item) &&
                            cannotAuthorCustomSql &&
                            !!savedChart
                        ) && (
                            <Menu.Item
                                color="red"
                                component="button"
                                leftSection={<MantineIcon icon={IconTrash} />}
                                onClick={(
                                    e: React.MouseEvent<HTMLButtonElement>,
                                ) => {
                                    e.stopPropagation();
                                    dispatch(
                                        explorerActions.removeCustomDimension(
                                            getItemId(item),
                                        ),
                                    );
                                }}
                            > <ShuziBiText i18nKey="lightdash:ui_delete_custom_dimension_f9ae8b26" /> </Menu.Item>
                        )}
                    </>
                )}

                {!basicActionsOnly &&
                customMetrics.length > 0 &&
                (isDimension(item) || isCustomSqlDimension(item)) ? (
                    <>
                        <Menu.Divider />

                        <Menu.Label><ShuziBiText i18nKey="lightdash:ui_add_custom_metrics_d684bf42" /></Menu.Label>
                        {customMetrics.map((metric) => (
                            <Menu.Item
                                key={metric}
                                role="menuitem"
                                component="button"
                                onClick={(
                                    e: React.MouseEvent<HTMLButtonElement>,
                                ) => {
                                    e.stopPropagation();

                                    if (onQuickCreateMetric) {
                                        onQuickCreateMetric(metric);
                                    } else {
                                        dispatch(
                                            explorerActions.toggleAdditionalMetricModal(
                                                {
                                                    type: metric,
                                                    item,
                                                    isEditing: false,
                                                    mergeSourceId:
                                                        customMetricSourceId,
                                                },
                                            ),
                                        );
                                    }

                                    track({
                                        name: EventName.ADD_CUSTOM_METRIC_CLICKED,
                                    });
                                }}
                            >
                                {shuziBiTranslateSource(friendlyName(metric))}
                            </Menu.Item>
                        ))}
                    </>
                ) : null}

                {!basicActionsOnly &&
                isDimension(item) &&
                (item.type === DimensionType.NUMBER ||
                    (item.type === DimensionType.STRING &&
                        isCustomGroupBinsEnabled)) ? (
                    <>
                        <Menu.Divider />
                        <Menu.Item
                            component="button"
                            leftSection={<MantineIcon icon={IconSparkles} />}
                            onClick={(
                                e: React.MouseEvent<HTMLButtonElement>,
                            ) => {
                                e.stopPropagation();

                                track({
                                    name: EventName.ADD_CUSTOM_DIMENSION_CLICKED,
                                });
                                dispatch(
                                    explorerActions.toggleCustomDimensionModal({
                                        item,
                                        isEditing: false,
                                    }),
                                );
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_add_custom_dimensions_edc3dfc9" /> </Menu.Item>
                    </>
                ) : null}
            </Menu.Dropdown>


            <Box
                component="div"
                onClick={(e: React.MouseEvent<HTMLDivElement>) => {
                    e.stopPropagation();
                    e.preventDefault();
                }}
            >
                <Menu.Target>
                    <Tooltip
                        openDelay={500}
                        position="top"
                        label={shuziBiTranslate("lightdash:ui_view_options_9429b7b9")}
                        disabled={isOpened}
                    >
                        <ActionIcon
                            aria-label={shuziBiTranslate("lightdash:ui_view_options_9429b7b9")}
                            variant="transparent"
                        >
                            <MantineIcon
                                icon={IconDots}
                                color={isOpened ? 'black' : undefined}
                            />
                        </ActionIcon>
                    </Tooltip>
                </Menu.Target>
            </Box>
        </Menu>
    ) : (
        <Box w={28} />
    );
};

export default TreeSingleNodeActions;
