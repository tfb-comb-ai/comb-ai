// @ts-nocheck
import { hasIntersection } from '@lightdash/common';
import {
    Badge,
    Group,
    Highlight,
    NavLink,
    Text,
    HoverCard,
} from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import intersectionBy from 'lodash/intersectionBy';
import { memo, useCallback, useMemo, type FC } from 'react';
import { useToggle } from 'react-use';
import {
    explorerActions,
    selectActiveFields,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../../../features/explorer/store';
import MantineIcon from '../../../../common/MantineIcon';
import { ItemDetailPreview } from '../ItemDetailPreview';
import previewClasses from '../ItemDetailPreview.module.css';
import { ITEM_DETAIL_PREVIEW_TRANSITION_PROPS } from '../itemDetailPreviewTransition';
import { buildGroupKey } from '../Virtualization/types';
import TreeNodes from './TreeNodes';
import { type GroupNode, type Node } from './types';
import useTableTree from './useTableTree';

const getAllChildrenKeys = (nodes: Node[]): string[] => {
    return nodes.flatMap(function loop(node): string[] {
        if (node.children) return Object.values(node.children).flatMap(loop);
        else return [node.key];
    });
};

type Props = {
    node: GroupNode;
};

const TreeGroupNodeComponent: FC<Props> = ({ node }) => {
    const dispatch = useExplorerDispatch();
    const selectedItems = useExplorerSelector(selectActiveFields);
    const isSearching = useTableTree((ctx) => ctx.isSearching);
    const searchQuery = useTableTree((ctx) => ctx.searchQuery);
    const searchResults = useTableTree((ctx) => ctx.searchResults);
    const tableName = useTableTree((ctx) => ctx.tableName);
    const treeSectionType = useTableTree((ctx) => ctx.treeSectionType);
    const expandedGroups = useTableTree((ctx) => ctx.expandedGroups);
    const onToggleGroup = useTableTree((ctx) => ctx.onToggleGroup);
    const isVirtualized = useTableTree((ctx) => ctx.isVirtualized);
    const depth = useTableTree((ctx) => ctx.depth);
    const contextGroupKey = useTableTree((ctx) => ctx.groupKey);
    const [isHover, toggleHover] = useToggle(false);



    const groupKey =
        contextGroupKey ?? buildGroupKey(tableName, treeSectionType, node.key);
    const isOpen = expandedGroups.has(groupKey);

    const allChildrenKeys = useMemo(() => getAllChildrenKeys([node]), [node]);

    const hasSelectedChildren = useMemo(
        () => hasIntersection(allChildrenKeys, Array.from(selectedItems)),
        [allChildrenKeys, selectedItems],
    );

    const selectedChildrenCount = useMemo(
        () => intersectionBy(allChildrenKeys, Array.from(selectedItems)).length,
        [allChildrenKeys, selectedItems],
    );

    const hasVisibleChildren = useMemo(
        () =>
            !isSearching ||
            hasIntersection(allChildrenKeys, Array.from(searchResults)),
        [isSearching, allChildrenKeys, searchResults],
    );

    const forceOpen = isSearching && hasVisibleChildren;
    const isNavLinkOpen = forceOpen || isOpen;

    const { description, label } = node;





    const onOpenDescriptionView = useCallback(() => {
        toggleHover(false);

        dispatch(
            explorerActions.openItemDetail({
                itemType: 'group',
                label,
                description,
            }),
        );
    }, [toggleHover, dispatch, label, description]);

    const handleToggleOpen = useCallback(
        () => onToggleGroup(groupKey),
        [onToggleGroup, groupKey],
    );
    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            if (event.nativeEvent.code === 'Space') {
                event.preventDefault();
                handleToggleOpen();
            }
        },
        [handleToggleOpen],
    );
    const handleMouseEnter = useCallback(
        () => toggleHover(true),
        [toggleHover],
    );
    const handleMouseLeave = useCallback(
        () => toggleHover(false),
        [toggleHover],
    );

    const handleDropdownClick = useCallback(




        (event: React.MouseEvent) => event.stopPropagation(),
        [],
    );

    const icon = useMemo(
        () => (
            <MantineIcon
                icon={IconChevronRight}
                size={14}
                style={{
                    margin: 1,
                    transition: 'transform 200ms ease',
                    transform: isNavLinkOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                }}
            />
        ),
        [isNavLinkOpen],
    );



    const pl = useMemo(() => {
        if (isVirtualized) {

            return `${12 + (depth ?? 0) * 20}px`;
        }
        return undefined;
    }, [depth, isVirtualized]);

    if (!hasVisibleChildren) return null;

    return (
        <NavLink
            component="button"
            opened={isNavLinkOpen}
            onClick={handleToggleOpen}
            onKeyDown={handleKeyDown}


            disableRightSectionRotation
            rightSection={<></>}
            leftSection={icon}

            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            pl={pl}
            label={
                <Group>
                    {!isOpen && hasSelectedChildren && (
                        <Badge>{selectedChildrenCount}</Badge>
                    )}
                    <HoverCard
                        openDelay={300}
                        keepMounted={false}
                        withArrow
                        disabled={!description}
                        position="right"



                        offset={80}
                        transitionProps={ITEM_DETAIL_PREVIEW_TRANSITION_PROPS}
                    >
                        <HoverCard.Target>
                            <Text
                                truncate
                                fz="sm"
                                ff="var(--mantine-font-family)"
                            >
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




                            maw={500}
                            className={previewClasses.previewDropdown}
                            onClick={handleDropdownClick}
                        >
                            <ItemDetailPreview
                                onViewDescription={onOpenDescriptionView}
                                description={description}
                            />
                        </HoverCard.Dropdown>
                    </HoverCard>
                </Group>
            }
        >

            {isNavLinkOpen && !isVirtualized && (
                <TreeNodes nodeMap={node.children} />
            )}
        </NavLink>
    );
};

const TreeGroupNode = memo(TreeGroupNodeComponent);
TreeGroupNode.displayName = 'TreeGroupNode';

export default TreeGroupNode;
