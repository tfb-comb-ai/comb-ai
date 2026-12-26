// @ts-nocheck
import {
    getItemId,
    isDashboardDataAppTileType,
    isField,
    type AndFilterGroup,
    type DashboardFilterableField,
    type DashboardFilters,
    type DashboardTile,
    type FilterableItem,
} from '@lightdash/common';
import { v4 as uuid4 } from 'uuid';
import { doesFilterApplyToTile } from '../../../../features/dashboardFilters/FilterConfiguration/utils';

type GetAutocompleteFilterGroupArgs = {
    filterId: string;
    item: FilterableItem;
    dashboardFilters: DashboardFilters | undefined;
    dashboardTiles: DashboardTile[] | undefined;
    filterableFieldsByTileUuid:
        | Record<string, DashboardFilterableField[]>
        | undefined;
    activeTabUuid: string | undefined;
};

export const getAutocompleteFilterGroup = ({
    filterId,
    item,
    dashboardFilters,
    dashboardTiles,
    filterableFieldsByTileUuid,
    activeTabUuid,
}: GetAutocompleteFilterGroupArgs): AndFilterGroup | undefined => {
    if (!dashboardFilters || !isField(item)) {
        return undefined;
    }

    const currentFieldId = getItemId(item);


    const currentFilter = dashboardFilters.dimensions.find(
        (f) => f.id === filterId,
    );







    const tilesForOverlapCheck = dashboardTiles?.filter(
        (tile) =>
            !isDashboardDataAppTileType(tile) &&
            (!activeTabUuid || tile.tabUuid === activeTabUuid),
    );


    const currentFilterTileUuids =
        tilesForOverlapCheck && filterableFieldsByTileUuid
            ? new Set(
                  tilesForOverlapCheck
                      .filter((tile) => {


                          if (!currentFilter) {
                              const tileFields =
                                  filterableFieldsByTileUuid[tile.uuid];
                              return tileFields?.some(
                                  (f) => getItemId(f) === currentFieldId,
                              );
                          }

                          return doesFilterApplyToTile(
                              currentFilter,
                              tile,
                              filterableFieldsByTileUuid,
                          );
                      })
                      .map((tile) => tile.uuid),
              )
            : null;

    return {
        id: uuid4(),
        and: dashboardFilters.dimensions.filter((dimensionFilterRule) => {

            if (dimensionFilterRule.id === filterId) {
                return false;
            }




            if (dimensionFilterRule.target.fieldId === currentFieldId) {
                return false;
            }




            if (
                currentFilterTileUuids &&
                tilesForOverlapCheck &&
                filterableFieldsByTileUuid
            ) {
                const hasOverlap = tilesForOverlapCheck.some(
                    (tile) =>
                        currentFilterTileUuids.has(tile.uuid) &&
                        doesFilterApplyToTile(
                            dimensionFilterRule,
                            tile,
                            filterableFieldsByTileUuid,
                        ),
                );
                if (!hasOverlap) {
                    return false;
                }
            }

            return true;
        }),
    };
};
