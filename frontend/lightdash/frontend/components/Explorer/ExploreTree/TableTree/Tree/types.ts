// @ts-nocheck
import {
    type AdditionalMetric,
    type CustomDimension,
    type Dimension,
    type GitIntegrationConfiguration,
    type GroupType,
    type Metric,
    type OrderFieldsByStrategy,
} from '@lightdash/common';
import type { TreeSection } from '../Virtualization/types';

export type Node = {
    key: string;
    label: string;
    index: number;
    children?: NodeMap;
    description?: string;
};

export type GroupNode = Required<Node>;

export type NodeMap = Record<string, Node>;

export const isGroupNode = (node: Node): node is GroupNode =>
    'children' in node;

export type NodeItem = Dimension | Metric | AdditionalMetric | CustomDimension;

export type TreeProviderProps = {
    orderFieldsBy?: OrderFieldsByStrategy;
    searchQuery?: string;
    itemsMap: Record<string, NodeItem>;
    missingCustomMetrics?: AdditionalMetric[];

    dashboardMetricIds?: Set<string>;
    itemsAlerts?: {
        [id: string]: {
            errors?: { message: string }[];
            warnings?: { message: string }[];
            infos?: { message: string }[];
        };
    };
    missingCustomDimensions?: CustomDimension[];
    groupDetails?: Record<string, GroupType>;
    isGithubIntegrationEnabled?: boolean;
    gitIntegration?: GitIntegrationConfiguration;
    onItemClick: (key: string, item: NodeItem) => void;
    searchResults: string[];
    tableName: string;
    treeSectionType: TreeSection;
    expandedGroups: Set<string>;
    onToggleGroup: (groupKey: string) => void;
};

export type TableTreeContext = TreeProviderProps & {
    nodeMap: NodeMap;
    isSearching: boolean;
    searchResults: string[];
    isVirtualized?: boolean;
    depth?: number;
    groupKey?: string;
};
