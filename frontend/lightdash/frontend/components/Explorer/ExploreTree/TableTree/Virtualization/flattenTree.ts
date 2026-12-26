// @ts-nocheck

// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
import {
    getItemId,
    isAdditionalMetric,
    isCustomDimension,
    OrderFieldsByStrategy,
    type AdditionalMetric,
    type CompiledTable,
    type CustomDimension,
    type Explore,
} from '@lightdash/common';
import { LD_FIELD_COLORS } from '../../../../../theme';
import { sortNodes } from '../Tree/sortNodes';
import {
    isGroupNode,
    type NodeMap,
    type Node as TreeNode,
} from '../Tree/types';
import { getNodeMapFromItemsMap } from '../Tree/utils';
import {
    buildGroupKey,
    buildSectionKey,
    ITEM_HEIGHTS,
    TreeSection,
    type EmptyStateItem,
    type FlattenedItem,
    type FlattenedTreeData,
    type FlattenTreeOptions,
    type MissingFieldItem,
    type SectionContext,
    type SectionHeaderItem,
    type SectionInfo,
    type TableHeaderItem,
    type TreeNodeItem,
} from './types';






function flattenNodeRecursive(
    node: TreeNode,
    sectionKey: string,
    sectionType: TreeSection,
    tableName: string,
    expandedGroups: Set<string>,
    searchResults: string[],
    isSearching: boolean,
    activeFields: Set<string>,
    depth: number = 0,
    parentPath: string = '',
): TreeNodeItem[] {
    const items: TreeNodeItem[] = [];


    const isVisible = !isSearching || searchResults.includes(node.key);

    const isGroup = isGroupNode(node);

    if (!isGroup && (!isVisible || activeFields.has(node.key))) return items;


    if (isGroup) {
        const groupNode = node;
        const hasVisibleDescendant = (treeNode: TreeNode): boolean => {
            if (isGroupNode(treeNode)) {
                return Object.values(treeNode.children).some(
                    hasVisibleDescendant,
                );
            }
            if (activeFields.has(treeNode.key)) return false;
            return !isSearching || searchResults.includes(treeNode.key);
        };

        const isGroupVisible =
            (isSearching && searchResults.includes(node.key)) ||
            Object.values(groupNode.children).some(hasVisibleDescendant);

        if (!isGroupVisible) {
            return items;
        }


        const groupKey = buildGroupKey(
            tableName,
            sectionType,
            node.key,
            parentPath,
        );
        const isExpanded = expandedGroups.has(groupKey) || isSearching;

        items.push({
            id: groupKey,
            type: 'tree-node',
            estimatedHeight: ITEM_HEIGHTS.TREE_GROUP_NODE,
            data: {
                node,
                isGroup: true,
                isExpanded,
                sectionKey,
                depth,
            },
        });


        if (isExpanded) {

            const childParentPath = parentPath
                ? `${parentPath}-${node.key}`
                : node.key;

            Object.values(groupNode.children).forEach((child) => {
                items.push(
                    ...flattenNodeRecursive(
                        child,
                        sectionKey,
                        sectionType,
                        tableName,
                        expandedGroups,
                        searchResults,
                        isSearching,
                        activeFields,
                        depth + 1,
                        childParentPath,
                    ),
                );
            });
        }
    } else {

        items.push({
            id: `${tableName}-${sectionType}-node-${node.key}`,
            type: 'tree-node',
            estimatedHeight: ITEM_HEIGHTS.TREE_SINGLE_NODE,
            data: {
                node,
                isGroup: false,
                sectionKey,
                depth,
            },
        });
    }

    return items;
}




function flattenSection(
    sectionInfo: SectionInfo,
    tableName: string,
    expandedGroups: Set<string>,
    searchResults: string[],
    isSearching: boolean,
    options: FlattenTreeOptions,
    sectionContexts: Map<string, SectionContext>,
    baseDepth: number = 0,
): TreeNodeItem[] {

    const nodeMapKey = `${tableName}-${sectionInfo.type}`;
    const nodeMap = options.sectionNodeMaps.get(nodeMapKey);


    if (!nodeMap) {
        return [];
    }


    const sectionKey = buildSectionKey(tableName, sectionInfo.type);
    const sectionContext: SectionContext = {
        tableName,
        sectionType: sectionInfo.type,
        itemsMap: sectionInfo.itemsMap,
        nodeMap,
        missingCustomMetrics:
            sectionInfo.type === TreeSection.CustomMetrics &&
            sectionInfo.missingItems
                ? sectionInfo.missingItems.filter((i) => isAdditionalMetric(i))
                : undefined,
        missingCustomDimensions:
            sectionInfo.type === TreeSection.CustomDimensions &&
            sectionInfo.missingItems
                ? sectionInfo.missingItems.filter((i) => isCustomDimension(i))
                : undefined,
        dashboardMetricIds: options.dashboardMetricIds,
        itemsAlerts: sectionInfo.itemsAlerts,
        orderFieldsBy: sectionInfo.orderFieldsBy,
        isGithubIntegrationEnabled: options.isGithubIntegrationEnabled,
        gitIntegration: options.gitIntegration,
        searchQuery: options.searchQuery,
        searchResults,
    };
    sectionContexts.set(sectionKey, sectionContext);

    const items: TreeNodeItem[] = [];


    const orderStrategy =
        sectionInfo.orderFieldsBy ?? OrderFieldsByStrategy.LABEL;
    const sortedNodes = Object.values(nodeMap).sort(
        sortNodes(orderStrategy, sectionInfo.itemsMap),
    );

    sortedNodes.forEach((node) => {
        items.push(
            ...flattenNodeRecursive(
                node,
                sectionKey,
                sectionInfo.type,
                tableName,
                expandedGroups,
                searchResults,
                isSearching,
                options.activeFields,
                baseDepth,
            ),
        );
    });

    return items;
}




function flattenTable(
    table: CompiledTable,
    options: FlattenTreeOptions,
    sectionContexts: Map<string, SectionContext>,
): FlattenedItem[] {
    const items: FlattenedItem[] = [];
    const tableName = table.name;
    const isExpanded =
        options.expandedTables.has(tableName) || options.isSearching;
    const searchResults = options.searchResultsMap[tableName] || [];


    const baseDepth = options.showMultipleTables ? 1 : 0;


    if (options.showMultipleTables) {
        items.push({
            id: `table-header-${tableName}`,
            type: 'table-header',
            estimatedHeight: ITEM_HEIGHTS.TABLE_HEADER,
            data: {
                table,
                isExpanded,
            },
        } satisfies TableHeaderItem);
    }


    if (!isExpanded) {
        return items;
    }


    const missingFieldsForTable = options.missingFieldIds;
    if (missingFieldsForTable.length > 0) {
        items.push({
            id: `${tableName}-section-missing`,
            type: 'section-header',
            estimatedHeight: ITEM_HEIGHTS.SECTION_HEADER,
            data: {
                tableName,
                treeSection: TreeSection.MissingFields,
                get label() { return shuziBiTranslate("lightdash:ui_missing_fields_f96deeb4"); },
                color: 'ldGray.6',
                depth: baseDepth,
            },
        } satisfies SectionHeaderItem);

        missingFieldsForTable.forEach((fieldId) => {
            items.push({
                id: `${tableName}-missing-${fieldId}`,
                type: 'missing-field',
                estimatedHeight: ITEM_HEIGHTS.MISSING_FIELD,
                data: {
                    fieldId,
                    tableName,
                    isDimension: options.selectedDimensions.includes(fieldId),
                },
            } satisfies MissingFieldItem);
        });
    }


    const sectionHasResults = (sectionResults: TreeNodeItem[]) => {
        return sectionResults.length > 0;
    };


    const dimensionsMap = Object.values(table.dimensions).reduce(
        (acc, item) => ({ ...acc, [getItemId(item)]: item }),
        {},
    );
    const hasDimensions = Object.keys(dimensionsMap).length > 0;

    if (
        hasDimensions ||
        (!options.isSearching && !hasDimensions) ||
        (options.isSearching && searchResults.length > 0)
    ) {
        items.push({
            id: `${tableName}-section-dimensions`,
            type: 'section-header',
            estimatedHeight: ITEM_HEIGHTS.SECTION_HEADER,
            data: {
                tableName,
                treeSection: TreeSection.Dimensions,
                get label() { return shuziBiTranslate("lightdash:ui_dimensions_ad208875"); },
                color: LD_FIELD_COLORS.dimension.color,
                depth: baseDepth,
            },
        } satisfies SectionHeaderItem);
    }

    if (hasDimensions) {
        const dimensionItems = flattenSection(
            {
                type: TreeSection.Dimensions,
                get label() { return shuziBiTranslate("lightdash:ui_dimensions_ad208875"); },
                color: LD_FIELD_COLORS.dimension.color,
                itemsMap: dimensionsMap,
                orderFieldsBy: table.orderFieldsBy,
            },
            tableName,
            options.expandedGroups,
            searchResults,
            options.isSearching,
            options,
            sectionContexts,
            baseDepth,
        );

        if (sectionHasResults(dimensionItems) || !options.isSearching) {
            items.push(...dimensionItems);
        }
    } else if (!options.isSearching) {
        items.push({
            id: `${tableName}-empty-dimensions`,
            type: 'empty-state',
            estimatedHeight: ITEM_HEIGHTS.EMPTY_STATE,
            data: {
                tableName,
                treeSection: TreeSection.Dimensions,
                get message() { return shuziBiTranslate("lightdash:ui_no_dimensions_defined_in_your_dbt_project_af153055"); },
            },
        } satisfies EmptyStateItem);
    }


    const metricsMap = Object.values(table.metrics).reduce(
        (acc, item) => ({ ...acc, [getItemId(item)]: item }),
        {},
    );
    const hasMetrics = Object.keys(metricsMap).length > 0;

    if (
        hasMetrics ||
        (!options.isSearching && !hasMetrics) ||
        (options.isSearching && searchResults.length > 0)
    ) {
        items.push({
            id: `${tableName}-section-metrics`,
            type: 'section-header',
            estimatedHeight: ITEM_HEIGHTS.SECTION_HEADER,
            data: {
                tableName,
                treeSection: TreeSection.Metrics,
                get label() { return shuziBiTranslate("lightdash:ui_metrics_ed37937b"); },
                color: LD_FIELD_COLORS.metric.color,
                depth: baseDepth,
                helpButton: !hasMetrics
                    ? {
                          href: "/docs?p=modeling/fields",
                          tooltipText:
                              'No metrics defined in your dbt project. Click to view docs and learn how to add a metric to your project.',
                      }
                    : undefined,
            },
        } satisfies SectionHeaderItem);
    }

    if (hasMetrics) {
        const metricItems = flattenSection(
            {
                type: TreeSection.Metrics,
                get label() { return shuziBiTranslate("lightdash:ui_metrics_ed37937b"); },
                color: LD_FIELD_COLORS.metric.color,
                itemsMap: metricsMap,
                orderFieldsBy: table.orderFieldsBy,
            },
            tableName,
            options.expandedGroups,
            searchResults,
            options.isSearching,
            options,
            sectionContexts,
            baseDepth,
        );

        if (sectionHasResults(metricItems) || !options.isSearching) {
            items.push(...metricItems);
        }
    }


    const customMetricsForTable = options.additionalMetrics.filter(
        (metric) => metric.table === tableName,
    );
    const customMetricsMap = [
        ...customMetricsForTable,
        ...options.missingCustomMetrics.filter((m) => m.table === tableName),
    ].reduce((acc, item) => ({ ...acc, [getItemId(item)]: item }), {});

    if (Object.keys(customMetricsMap).length > 0) {
        items.push({
            id: `${tableName}-section-custom-metrics`,
            type: 'section-header',
            estimatedHeight: ITEM_HEIGHTS.SECTION_HEADER,
            data: {
                tableName,
                treeSection: TreeSection.CustomMetrics,
                get label() { return shuziBiTranslate("lightdash:ui_custom_metrics_9dc738ce"); },
                color: LD_FIELD_COLORS.metric.color,
                depth: baseDepth,
                helpButton: {
                    href: "/docs?p=modeling/fields",
                    tooltipText:
                        'Add custom metrics by hovering over the dimension of your choice & selecting the three-dot Action Menu. Click to view docs.',
                },
            },
        } satisfies SectionHeaderItem);


        const customMetricsIssues = options.additionalMetrics.reduce(
            (acc, item) => {
                const foundDuplicateId = Object.keys(metricsMap).includes(
                    getItemId(item),
                );
                return {
                    ...acc,
                    [getItemId(item)]: {
                        errors: foundDuplicateId
                            ? [
                                  {
                                      get message() { return shuziBiTranslate("lightdash:ui_a_metric_with_this_id_already_exists_in_the_table_rename_your_custom_metric_to_prevent_conflicts_fa1a4db6"); },
                                  },
                              ]
                            : undefined,
                    },
                };
            },
            {},
        );

        const customMetricItems = flattenSection(
            {
                type: TreeSection.CustomMetrics,
                get label() { return shuziBiTranslate("lightdash:ui_custom_metrics_9dc738ce"); },
                color: LD_FIELD_COLORS.metric.color,
                itemsMap: customMetricsMap,
                missingItems: options.missingCustomMetrics.filter(
                    (m) => m.table === tableName,
                ),
                itemsAlerts: customMetricsIssues,
                orderFieldsBy: table.orderFieldsBy,
            },
            tableName,
            options.expandedGroups,
            searchResults,
            options.isSearching,
            options,
            sectionContexts,
            baseDepth,
        );

        items.push(...customMetricItems);
    }


    const customDimensionsForTable =
        options.customDimensions?.filter((dim) => dim.table === tableName) ||
        [];
    const customDimensionsMap = customDimensionsForTable.reduce(
        (acc, item) => ({ ...acc, [getItemId(item)]: item }),
        {},
    );

    if (Object.keys(customDimensionsMap).length > 0) {
        items.push({
            id: `${tableName}-section-custom-dimensions`,
            type: 'section-header',
            estimatedHeight: ITEM_HEIGHTS.SECTION_HEADER,
            data: {
                tableName,
                treeSection: TreeSection.CustomDimensions,
                get label() { return shuziBiTranslate("lightdash:ui_custom_dimensions_9efb23c0"); },
                color: LD_FIELD_COLORS.dimension.color,
                depth: baseDepth,
            },
        } satisfies SectionHeaderItem);

        const customDimensionItems = flattenSection(
            {
                type: TreeSection.CustomDimensions,
                get label() { return shuziBiTranslate("lightdash:ui_custom_dimensions_9efb23c0"); },
                color: LD_FIELD_COLORS.dimension.color,
                itemsMap: customDimensionsMap,
                missingItems: options.missingCustomDimensions.filter(
                    (d) => d.table === tableName,
                ),
                orderFieldsBy: table.orderFieldsBy,
            },
            tableName,
            options.expandedGroups,
            searchResults,
            options.isSearching,
            options,
            sectionContexts,
            baseDepth,
        );

        items.push(...customDimensionItems);
    }

    return items;
}





export function flattenTreeForVirtualization(
    options: FlattenTreeOptions,
): FlattenedTreeData {
    const items: FlattenedItem[] = [];
    const sectionContexts = new Map<string, SectionContext>();


    const visibleTables = options.tables.filter((table) => {
        if (!options.isSearching) return true;
        const results = options.searchResultsMap[table.name] || [];
        return results.length > 0;
    });

    visibleTables.forEach((table) => {
        items.push(...flattenTable(table, options, sectionContexts));
    });

    return {
        items,
        sectionContexts,
    };
}

export function getNodeMapsForVirtualization(
    explore: Explore,
    additionalMetrics: AdditionalMetric[],
    customDimensions: CustomDimension[],
) {
    const maps = new Map<string, NodeMap>();

    Object.values(explore.tables).forEach((table) => {
        const tableName = table.name;


        const dimensionsMap = Object.fromEntries(
            Object.values(table.dimensions).map((d) => [getItemId(d), d]),
        );
        if (Object.keys(dimensionsMap).length > 0) {
            maps.set(
                `${tableName}-dimensions`,
                getNodeMapFromItemsMap(
                    dimensionsMap,
                    table.groupDetails,
                    table.orderFieldsBy,
                ),
            );
        }


        const metricsMap = Object.fromEntries(
            Object.values(table.metrics).map((m) => [getItemId(m), m]),
        );
        if (Object.keys(metricsMap).length > 0) {
            maps.set(
                `${tableName}-metrics`,
                getNodeMapFromItemsMap(
                    metricsMap,
                    table.groupDetails,
                    table.orderFieldsBy,
                ),
            );
        }


        const customMetricsForTable = additionalMetrics.filter(
            (metric) => metric.table === tableName,
        );
        if (customMetricsForTable.length > 0) {
            const customMetricsMap = Object.fromEntries(
                customMetricsForTable.map((m) => [getItemId(m), m]),
            );
            maps.set(
                `${tableName}-custom-metrics`,
                getNodeMapFromItemsMap(
                    customMetricsMap,
                    table.groupDetails,
                    table.orderFieldsBy,
                ),
            );
        }


        const customDimensionsForTable =
            customDimensions?.filter((dim) => dim.table === tableName) || [];
        if (customDimensionsForTable.length > 0) {
            const customDimensionsMap = Object.fromEntries(
                customDimensionsForTable.map((d) => [getItemId(d), d]),
            );
            maps.set(
                `${tableName}-custom-dimensions`,
                getNodeMapFromItemsMap(
                    customDimensionsMap,
                    table.groupDetails,
                    table.orderFieldsBy,
                ),
            );
        }
    });

    return maps;
}
