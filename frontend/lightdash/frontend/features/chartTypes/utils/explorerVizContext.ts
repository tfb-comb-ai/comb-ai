// @ts-nocheck
import {
    deriveDataAppVizFieldMetadata,
    getEffectiveOptionValues,
    type DataAppVizContext,
    type DataAppVizFieldMapping,
    type DataAppVizOptionValues,
    type DataAppVizSchema,
    type ItemsMap,
    type ReadyQueryResultsPage,
    type ResultRow,
} from '@lightdash/common';
import { type DataAppVizResolvedColors } from '../hooks/useDataAppVizResolvedColors';
import {
    autoMapDataAppVizFields,
    reconcileDataAppVizFieldMapping,
} from './autoMapDataAppVizFields';

type Args = {
    schema: DataAppVizSchema;
    itemsMap: ItemsMap;


    persistedFieldMapping: DataAppVizFieldMapping | null;
    rows: ResultRow[];
    pivotDetails: ReadyQueryResultsPage['pivotDetails'];
    colorPalette: string[];
    optionValues: DataAppVizOptionValues;
    resolvedColors: DataAppVizResolvedColors;
};

export const resolveExplorerVizFieldMapping = ({
    schema,
    itemsMap,
    persistedFieldMapping,
}: Pick<
    Args,
    'schema' | 'itemsMap' | 'persistedFieldMapping'
>): DataAppVizFieldMapping =>
    persistedFieldMapping
        ? reconcileDataAppVizFieldMapping(
              schema.fields,
              itemsMap,
              persistedFieldMapping,
          )
        : autoMapDataAppVizFields(schema.fields, itemsMap);



export const buildExplorerVizContext = ({
    schema,
    itemsMap,
    persistedFieldMapping,
    rows,
    pivotDetails,
    colorPalette,
    optionValues,
    resolvedColors,
}: Args): DataAppVizContext => {
    const fieldMapping = resolveExplorerVizFieldMapping({
        schema,
        itemsMap,
        persistedFieldMapping,
    });
    return {
        fieldMapping,
        fields: deriveDataAppVizFieldMetadata(fieldMapping, itemsMap),
        rows,
        options: getEffectiveOptionValues(schema.configOptions, optionValues),
        colorPalette,
        ...resolvedColors,
        pivotDetails,
        underlyingData: { enabled: false },
        drillDown: { enabled: false },
        pointMenu: { enabled: false },
    };
};
