// @ts-nocheck
import {
    getDashboardFilterField,
    type DashboardFilterRule,
    type FilterableItem,
} from '@lightdash/common';
import { useCallback } from 'react';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';
import { useFilterableItemsMap } from './useFilterableItemsMap';

export type DashboardFilterFieldResolver = (
    filterRule: DashboardFilterRule,
) => FilterableItem | undefined;


export const useDashboardFilterField = (): DashboardFilterFieldResolver => {
    const fieldsMap = useFilterableItemsMap();
    const filterableFieldsByTileUuid = useDashboardContext(
        (c) => c.filterableFieldsByTileUuid,
    );

    return useCallback(
        (filterRule: DashboardFilterRule) =>
            getDashboardFilterField(
                fieldsMap,
                filterRule,
                filterableFieldsByTileUuid,
            ),
        [fieldsMap, filterableFieldsByTileUuid],
    );
};
