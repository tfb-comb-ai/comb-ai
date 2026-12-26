// @ts-nocheck
import { type FilterAutocompleteValue } from './field';

export type FieldValueSearchResult<T = unknown> = {
    search: string;

    results: T[];
    resultsWithLabels?: FilterAutocompleteValue[];


    note?: string;
    cached: boolean;
    refreshedAt: Date;
};
