// @ts-nocheck
import type {
    AdditionalMetric,
    CompiledTable,
    CustomDimension,
    Dimension,
    GitIntegrationConfiguration,
    Metric,
    OrderFieldsByStrategy,
} from '@lightdash/common';
import type { Node, NodeItem, NodeMap } from '../Tree/types';

export enum TreeSection {
    Dimensions = 'dimensions',
    Metrics = 'metrics',
    CustomMetrics = 'custom-metrics',
    CustomDimensions = 'custom-dimensions',
    MissingFields = 'missing-fields',
}





export function buildGroupKey(
    tableName: string,
    sectionType: TreeSection,
    nodeKey: string,
    parentPath: string = '',
): string {
    const pathPrefix = parentPath ? `${parentPath}-` : '';
    return `${tableName}-${sectionType}-group-${pathPrefix}${nodeKey}`;
}





export function buildSectionKey(
    tableName: string,
    sectionType: TreeSection,
): string {
    return `${tableName}-${sectionType}`;
}



export const ITEM_HEIGHTS = {
    TABLE_HEADER: 32,
    SECTION_HEADER: 42,
    TREE_SINGLE_NODE: 32,
    TREE_GROUP_NODE: 32,
    MISSING_FIELD: 32,
    EMPTY_STATE: 60,
} as const;


interface BaseFlattenedItem {
    id: string;
    estimatedHeight: number;
}


export interface TableHeaderItem extends BaseFlattenedItem {
    type: 'table-header';
    data: {
        table: CompiledTable;
        isExpanded: boolean;
    };
}


export interface SectionHelpButton {
    href: string;
    tooltipText: string;
}


export interface SectionHeaderItem extends BaseFlattenedItem {
    type: 'section-header';
    data: {
        tableName: string;
        treeSection: TreeSection;
        label: string;
        color: string;
        depth?: number;
        helpButton?: SectionHelpButton;
    };
}


export interface MissingFieldItem extends BaseFlattenedItem {
    type: 'missing-field';
    data: {
        fieldId: string;
        tableName: string;
        isDimension: boolean;
    };
}



export interface SectionContext {
    tableName: string;
    sectionType: TreeSection;
    itemsMap: Record<string, NodeItem>;
    nodeMap: NodeMap;
    missingCustomMetrics?: AdditionalMetric[];
    dashboardMetricIds?: Set<string>;
    missingCustomDimensions?: CustomDimension[];
    itemsAlerts?: {
        [id: string]: {
            errors?: { message: string }[];
            warnings?: { message: string }[];
            infos?: { message: string }[];
        };
    };
    orderFieldsBy?: OrderFieldsByStrategy;
    isGithubIntegrationEnabled?: boolean;
    gitIntegration?: GitIntegrationConfiguration;
    searchQuery?: string;
    searchResults: string[];
}



export interface TreeNodeItem extends BaseFlattenedItem {
    type: 'tree-node';
    data: {
        node: Node;
        isGroup: boolean;
        isExpanded?: boolean;
        sectionKey: string;
        depth: number;
    };
}


export interface EmptyStateItem extends BaseFlattenedItem {
    type: 'empty-state';
    data: {
        tableName: string;
        treeSection: 'dimensions' | 'metrics';
        message: string;
    };
}


export type FlattenedItem =
    | TableHeaderItem
    | SectionHeaderItem
    | MissingFieldItem
    | TreeNodeItem
    | EmptyStateItem;


export interface FlattenedTreeData {
    items: FlattenedItem[];
    sectionContexts: Map<string, SectionContext>;
}


export interface FlattenTreeOptions {

    tables: CompiledTable[];
    showMultipleTables: boolean;


    expandedTables: Set<string>;
    expandedGroups: Set<string>;


    searchQuery?: string;
    searchResultsMap: Record<string, string[]>;
    isSearching: boolean;


    additionalMetrics: AdditionalMetric[];
    customDimensions?: CustomDimension[];
    missingCustomMetrics: AdditionalMetric[];
    missingCustomDimensions: CustomDimension[];
    dashboardMetricIds?: Set<string>;
    missingFieldIds: string[];


    selectedDimensions: string[];


    activeFields: Set<string>;


    isGithubIntegrationEnabled?: boolean;
    gitIntegration?: GitIntegrationConfiguration;


    sectionNodeMaps: Map<string, NodeMap>;
}


export interface SectionInfo {
    type: TreeSection;
    label: string;
    color: string;
    itemsMap: Record<
        string,
        Dimension | Metric | AdditionalMetric | CustomDimension
    >;
    missingItems?: (AdditionalMetric | CustomDimension)[];
    itemsAlerts?: SectionContext['itemsAlerts'];
    orderFieldsBy?: OrderFieldsByStrategy;
}
