// @ts-nocheck
import {
    assertUnreachable,
    getDataAppVizFieldIds,
    getItemId,
    type DataAppVizField,
    type DataAppVizFieldMapping,
    type ItemsMap,
} from '@lightdash/common';
import { getDataAppVizFieldItems } from './getDataAppVizFieldItems';








export const poolKeyForSlot = (
    field: DataAppVizField,
): 'dimension' | 'metric' | 'column' => {
    switch (field.type) {
        case 'metric':
            return 'metric';
        case 'dimension':
        case 'series':
            return 'dimension';
        case 'column':
            return 'column';
        default:
            return assertUnreachable(
                field.type,
                `Unknown data app viz field type: ${field.type}`,
            );
    }
};



type Pools = Record<'dimension' | 'metric' | 'column', string[]>;

const poolsFor = (itemsMap: ItemsMap): Pools => {
    const { dimensions, metrics } = getDataAppVizFieldItems(itemsMap);
    return {
        dimension: dimensions.map(getItemId),
        metric: metrics.map(getItemId),
        column: [...metrics, ...dimensions].map(getItemId),
    };
};

const poolFor = (pools: Pools, field: DataAppVizField): string[] =>
    pools[poolKeyForSlot(field)];

const setBinding = (
    mapping: DataAppVizFieldMapping,
    field: DataAppVizField,
    ids: string[],
): void => {
    if (field.multiple) {
        mapping[field.name] = ids;
    } else if (ids[0]) {
        mapping[field.name] = ids[0];
    }
};





const fillSlots = (
    mapping: DataAppVizFieldMapping,
    taken: Set<string>,
    pools: Pools,
    slots: DataAppVizField[],
): void => {
    for (const field of slots) {
        if (mapping[field.name] !== undefined) continue;
        const next = poolFor(pools, field).find((id) => !taken.has(id));
        if (!next) continue;
        setBinding(mapping, field, [next]);
        taken.add(next);
    }
};

const fillMultipleSlots = (
    mapping: DataAppVizFieldMapping,
    taken: Set<string>,
    pools: Pools,
    slots: DataAppVizField[],
): void => {
    for (const field of slots) {
        if (!field.multiple || mapping[field.name] === undefined) continue;
        const extras = poolFor(pools, field).filter((id) => !taken.has(id));
        if (extras.length === 0) continue;
        mapping[field.name] = [
            ...getDataAppVizFieldIds(mapping[field.name]),
            ...extras,
        ];
        extras.forEach((id) => taken.add(id));
    }
};












export const autoMapDataAppVizFields = (
    fields: DataAppVizField[],
    itemsMap: ItemsMap,
): DataAppVizFieldMapping => {
    const pools = poolsFor(itemsMap);
    const mapping: DataAppVizFieldMapping = {};
    const taken = new Set<string>();

    fillSlots(
        mapping,
        taken,
        pools,
        fields.filter((f) => f.required),
    );


    fillMultipleSlots(
        mapping,
        taken,
        pools,
        fields.filter((f) => f.required),
    );
    fillSlots(
        mapping,
        taken,
        pools,
        fields.filter((f) => !f.required),
    );
    fillMultipleSlots(
        mapping,
        taken,
        pools,
        fields.filter((f) => !f.required),
    );

    return mapping;
};




















export const reconcileDataAppVizFieldMapping = (
    fields: DataAppVizField[],
    itemsMap: ItemsMap,
    persisted: DataAppVizFieldMapping,
): DataAppVizFieldMapping => {
    const pools = poolsFor(itemsMap);
    const mapping: DataAppVizFieldMapping = {};
    const taken = new Set<string>();

    for (const field of fields) {
        const persistedValue = persisted[field.name];
        if (persistedValue === undefined) continue;
        const valid = getDataAppVizFieldIds(persistedValue).filter(
            (id, index, ids) =>
                poolFor(pools, field).includes(id) && ids.indexOf(id) === index,
        );



        if (field.multiple) {
            if (
                valid.length > 0 ||
                (Array.isArray(persistedValue) && persistedValue.length === 0)
            ) {
                mapping[field.name] = valid;
                valid.forEach((id) => taken.add(id));
            }
        } else if (valid[0]) {
            mapping[field.name] = valid[0];
            taken.add(valid[0]);
        }
    }



    fillSlots(
        mapping,
        taken,
        pools,
        fields.filter((f) => f.required),
    );

    return mapping;
};


export const getUnboundRequiredDataAppVizFields = (
    fields: DataAppVizField[],
    mapping: DataAppVizFieldMapping,
): DataAppVizField[] =>
    fields.filter(
        (field) =>
            field.required &&
            getDataAppVizFieldIds(mapping[field.name]).length === 0,
    );
