// @ts-nocheck
import type { Range } from '@tanstack/react-virtual';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useMemo, useRef, type FC } from 'react';
import type { FlattenedTreeData } from './types';
import classes from './VirtualizedTreeList.module.css';
import VirtualTreeItem from './VirtualTreeItem';

interface VirtualizedTreeListProps {
    data: FlattenedTreeData;
    onToggleTable: (tableName: string) => void;
    onToggleGroup: (groupKey: string) => void;
    onSelectedFieldChange: (fieldId: string, isDimension: boolean) => void;
}





const VirtualizedTreeListComponent: FC<VirtualizedTreeListProps> = ({
    data,
    onToggleTable,
    onToggleGroup,
    onSelectedFieldChange,
}) => {
    const { items, sectionContexts } = data;
    const parentRef = useRef<HTMLDivElement>(null);
    const activeStickyIndexRef = useRef(0);


    const stickyIndexes = useMemo(
        () =>
            items
                .map((item, index) =>
                    item.type === 'table-header' ? index : -1,
                )
                .filter((index) => index !== -1),
        [items],
    );

    const isSticky = useCallback(
        (index: number) => stickyIndexes.includes(index),
        [stickyIndexes],
    );

    const isActiveSticky = useCallback(
        (index: number) => activeStickyIndexRef.current === index,
        [],
    );


    const rangeExtractor = useCallback(
        (range: Range) => {

            const foundStickyIndex = [...stickyIndexes]
                .reverse()
                .find((index) => range.startIndex >= index);


            if (foundStickyIndex !== undefined) {
                activeStickyIndexRef.current = foundStickyIndex;
                const next = new Set([
                    foundStickyIndex,
                    ...defaultRangeExtractor(range),
                ]);
                return [...next].sort((a, b) => a - b);
            }


            activeStickyIndexRef.current = -1;
            return defaultRangeExtractor(range);
        },
        [stickyIndexes],
    );


    const virtualizer = useVirtualizer({
        count: items.length,
        getScrollElement: () => parentRef.current,
        estimateSize: (index) => items[index].estimatedHeight,
        overscan: 5,
        rangeExtractor,
    });

    const virtualItems = virtualizer.getVirtualItems();

    return (
        <div
            ref={parentRef}
            data-testid="virtualized-tree-scroll-container"
            className={classes.scrollContainer}
        >
            <div
                className={classes.sizer}
                style={{ height: `${virtualizer.getTotalSize()}px` }}
            >
                {virtualItems.map((virtualItem) => {
                    const item = items[virtualItem.index];
                    const isStickyItem = isSticky(virtualItem.index);
                    const isActiveStickyItem = isActiveSticky(
                        virtualItem.index,
                    );

                    return (
                        <div
                            key={item.id}
                            data-index={virtualItem.index}
                            data-sticky-header={isStickyItem || undefined}
                            className={classes.item}
                            style={
                                isActiveStickyItem
                                    ? { position: 'sticky' }
                                    : {
                                          position: 'absolute',
                                          transform: `translateY(${virtualItem.start}px)`,
                                      }
                            }
                        >
                            <VirtualTreeItem
                                item={item}
                                sectionContexts={sectionContexts}
                                onToggleTable={onToggleTable}
                                onToggleGroup={onToggleGroup}
                                onSelectedFieldChange={onSelectedFieldChange}
                            />
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

const VirtualizedTreeList = memo(VirtualizedTreeListComponent);
VirtualizedTreeList.displayName = 'VirtualizedTreeList';

export default VirtualizedTreeList;
