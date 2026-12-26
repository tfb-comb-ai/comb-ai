// @ts-nocheck
import {
    getItemId,
    isCustomDimension,
    isDimension,
    isField,
    OrderFieldsByStrategy,
    type GroupType,
} from '@lightdash/common';
import Fuse from 'fuse.js';
import { MAX_GROUP_DEPTH } from './constants';
import { sortNodes } from './sortNodes';
import {
    isGroupNode,
    type GroupNode,
    type Node,
    type NodeItem,
    type NodeMap,
} from './types';

export const getSearchResults = (
    itemsMap: Record<string, NodeItem>,
    searchQuery?: string,
): string[] => {
    if (!searchQuery || searchQuery === '') {
        return [];
    }

    return new Fuse(Object.entries(itemsMap), {
        keys: ['1.label', '1.groupLabel', '1.shuziSynonyms'], // SHUZI-PATCH
        ignoreLocation: true,
        threshold: 0.3,
    })
        .search(searchQuery)
        .map((res) => res.item[0]);
};

const isBaseDimensionWithIntervalDefined = (item: NodeItem): boolean => {
    return isDimension(item) && item.isIntervalBase === true;
};

const createNodeWithGroup = (
    existingNode: NodeMap,
    item: Node,
    groups: string[],
    groupDetails: Record<string, GroupType>,
    isLegacyInterval: boolean,
    orderFieldsBy: OrderFieldsByStrategy,
    itemsMap: Record<string, NodeItem>,
): NodeMap => {
    if (groups.length === 0) {
        return {
            ...existingNode,
            [item.key]: item,
        };
    }

    const [head, ...tail] = groups;
    const groupDefinition = groupDetails[head] || {
        label: head,
    };

    const groupLabel = groupDefinition.label;


    const existingGroupNode: NodeMap[string] | undefined =
        existingNode[groupLabel];



    if (existingGroupNode && !isGroupNode(existingGroupNode)) {
        console.warn(
            `Field "${item.key}" cannot be grouped under "${groupLabel}" because a field with that key already exists. Adding to current level instead.`,
        );
        return {
            ...existingNode,
            [item.key]: item,
        };
    }

    const groupNode =
        existingGroupNode ||
        ({
            key: groupLabel,
            label: groupLabel,
            description: groupDefinition.description ?? '',
            children: {},
            index: item.index ?? Number.MAX_SAFE_INTEGER,
        } satisfies GroupNode);


    const updatedChildren: NodeMap =
        isLegacyInterval && tail.length === 0
            ? {
                  ...(groupNode.children || {}),
                  [item.key]: item,
              }
            : createNodeWithGroup(
                  groupNode.children || {},
                  item,
                  tail,
                  groupDetails,
                  isLegacyInterval,
                  orderFieldsBy,
                  itemsMap,
              );


    const sortedChildren = Object.values(updatedChildren).sort(
        sortNodes(orderFieldsBy, itemsMap),
    );


    const sortedChildrenMap = sortedChildren.reduce<NodeMap>(
        (acc, child) => ({
            ...acc,
            [child.key]: child,
        }),
        {},
    );


    const updatedGroupNode: GroupNode = {
        ...groupNode,
        children: sortedChildrenMap,
    };


    return {
        ...existingNode,
        [groupLabel]: updatedGroupNode,
    };
};

export const getNodeMapFromItemsMap = (
    itemsMap: Record<string, NodeItem>,
    groupDetails: Record<string, GroupType> = {},
    orderFieldsBy: OrderFieldsByStrategy = OrderFieldsByStrategy.LABEL,
): NodeMap => {

    const filteredItems = Object.entries(itemsMap).filter(([_itemId, item]) =>
        isCustomDimension(item) ? true : !item.hidden,
    );


    return filteredItems.reduce<NodeMap>((acc, [itemId, item]) => {

        const node: Node = isCustomDimension(item)
            ? {
                  key: itemId,
                  label: item.name,
                  index: Number.MAX_SAFE_INTEGER,
              }
            : {
                  key: itemId,
                  label: item.label || item.name,
                  index: item.index ?? Number.MAX_SAFE_INTEGER,
              };


        if (!isField(item)) {
            return {
                ...acc,
                [node.key]: node,
            };
        }


        if (isBaseDimensionWithIntervalDefined(item)) {
            return acc;
        }


        let groups: string[] = [...(item.groups || [])];


        let isLegacyInterval = false;

        if (item.groupLabel) {
            groups.push(item.groupLabel);
        }

        if (isDimension(item) && item.group) {
            const groupName = getItemId({
                table: item.table,
                name: item.group,
            });
            groups.push(groupName);
            isLegacyInterval = true;
        }


        const groupsWithMaxDepth = groups.slice(0, MAX_GROUP_DEPTH);
        if (
            groups.length > MAX_GROUP_DEPTH &&
            isDimension(item) &&
            item.timeInterval
        ) {

            groupsWithMaxDepth.push(groups[groups.length - 1]);
        }


        return createNodeWithGroup(
            acc,
            node,
            groupsWithMaxDepth,
            groupDetails,
            isLegacyInterval,
            orderFieldsBy,
            itemsMap,
        );
    }, {});
};
