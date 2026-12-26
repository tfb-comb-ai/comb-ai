// @ts-nocheck
import concat from 'lodash/concat';
import flatMap from 'lodash/flatMap';
import intersection from 'lodash/intersection';
import mapValues from 'lodash/mapValues';
import pickBy from 'lodash/pickBy';

type FilterableTable = {
    dimensions: Record<string, { tags?: string[] }>;
    metrics: Record<string, { tags?: string[] }>;
};

type FilterableExplore<T extends FilterableTable = FilterableTable> = {
    tags: string[];
    baseTable: string;
    tables: { [tableName: string]: T };
};

function matcher(tags: string[], availableTags: string[]) {
    return intersection(tags, availableTags).length > 0;
}

function hasFieldMatchingTags<T extends FilterableTable>(
    table: T,
    availableTags: string[],
) {
    return matcher(
        concat(
            flatMap(table.metrics, (m) => m.tags ?? []),
            flatMap(table.dimensions, (d) => d.tags ?? []),
        ),
        availableTags,
    );
}

function hasTableAnyFieldTags<T extends FilterableTable>(table: T) {
    const allFields = concat(
        Object.values(table.metrics),
        Object.values(table.dimensions),
    );
    return allFields.some((field) => field.tags !== undefined);
}

function hasMatchingTags<
    E extends FilterableExplore,
    T extends FilterableTable,
>(explore: E, baseTable: T, availableTags: string[]) {
    if (matcher(explore.tags, availableTags)) {
        return true;
    }

    if (hasFieldMatchingTags(baseTable, availableTags)) {
        return true;
    }

    return false;
}
































export function filterExploreByTags<E extends FilterableExplore>({
    explore,
    availableTags,
}: {
    explore: E;
    availableTags: string[] | null;
}) {
    if (!availableTags || availableTags.length === 0) {
        return explore;
    }

    const baseTable = explore.tables[explore.baseTable];
    if (!baseTable) {
        throw new Error(`Base table not found`);
    }

    if (!hasMatchingTags(explore, baseTable, availableTags)) {
        return undefined;
    }


    const filteredExplore: E = {
        ...explore,
        tables: mapValues(explore.tables, (table) => {
            if (hasTableAnyFieldTags(table)) {

                return {
                    ...table,
                    dimensions: pickBy(table.dimensions, (d) =>
                        matcher(d.tags ?? [], availableTags),
                    ),
                    metrics: pickBy(table.metrics, (m) =>
                        matcher(m.tags ?? [], availableTags),
                    ),
                };
            }


            if (matcher(explore.tags, availableTags)) {

                return table;
            }


            return {
                ...table,
                dimensions: {},
                metrics: {},
            };
        }),
    };

    return filteredExplore;
}
