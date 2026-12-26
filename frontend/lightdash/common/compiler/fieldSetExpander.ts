// @ts-nocheck
import { type FieldSetDefinition } from '../types/dbt';
import { CompileError } from '../types/errors';
import { type Table } from '../types/explore';



type SetExpansionTable = Pick<Table, 'name' | 'sets'>;




function separateInclusionsAndExclusions(fields: string[]): {
    inclusions: string[];
    exclusions: Set<string>;
} {
    const inclusions: string[] = [];
    const exclusions: Set<string> = new Set();

    for (const field of fields) {
        if (field.startsWith('-')) {
            exclusions.add(field.substring(1));
        } else {
            inclusions.push(field);
        }
    }

    return { inclusions, exclusions };
}




function applyExclusionsAndDeduplicate(
    expandedFields: string[],
    exclusions: Set<string>,
): string[] {
    const result: string[] = [];
    const seen = new Set<string>();

    for (const field of expandedFields) {
        if (!exclusions.has(field) && !seen.has(field)) {
            result.push(field);
            seen.add(field);
        }
    }

    return result;
}





function expandSingleSet(
    setName: string,
    setDefinition: FieldSetDefinition,
    currentTable: SetExpansionTable,
    depth = 1,
): string[] {
    if (depth > 3) {
        throw new CompileError(
            `Set nesting limit reached. Only up to 3 levels of nesting are allowed.`,
        );
    }

    const { inclusions, exclusions } = separateInclusionsAndExclusions(
        setDefinition.fields,
    );

    const expandedFields: string[] = [];

    for (const setField of inclusions) {
        if (setField.endsWith('*')) {

            const nestedSetName = setField.substring(0, setField.length - 1);


            if (!currentTable.sets || !currentTable.sets[nestedSetName]) {
                const availableSets = currentTable.sets
                    ? Object.keys(currentTable.sets).join(', ')
                    : 'none';
                throw new CompileError(
                    `Nested set "${nestedSetName}" referenced by set "${setName}" not found in table "${currentTable.name}". Available sets: ${availableSets}`,
                );
            }

            const nestedSetDef = currentTable.sets[nestedSetName];


            if (
                nestedSetDef.fields.some(
                    (f) =>
                        f.endsWith('*') &&
                        f.substring(0, f.length - 1) === setName,
                )
            ) {
                throw new CompileError(
                    `Circular reference detected: set "${setName}" references set "${nestedSetName}", which references "${setName}"`,
                );
            }


            const nestedExpanded = expandSingleSet(
                nestedSetName,
                nestedSetDef,
                currentTable,
                depth + 1,
            );
            expandedFields.push(...nestedExpanded);
        } else {

            expandedFields.push(setField);
        }
    }


    return applyExclusionsAndDeduplicate(expandedFields, exclusions);
}




function expandSetReferences(
    inclusions: string[],
    currentTable: SetExpansionTable,
): string[] {
    const expandedFields: string[] = [];

    for (const inclusion of inclusions) {
        if (inclusion.endsWith('*')) {

            const setName = inclusion.substring(0, inclusion.length - 1);


            if (!currentTable.sets || !currentTable.sets[setName]) {
                const availableSets = currentTable.sets
                    ? Object.keys(currentTable.sets).join(', ')
                    : 'none';
                throw new CompileError(
                    `Set "${setName}" not found in table "${currentTable.name}". Available sets: ${availableSets}`,
                );
            }

            const setDefinition = currentTable.sets[setName];


            const setFields = expandSingleSet(
                setName,
                setDefinition,
                currentTable,
            );
            expandedFields.push(...setFields);
        } else {

            expandedFields.push(inclusion);
        }
    }

    return expandedFields;
}

export type LenientSetExpansionResult = {
    fields: string[];
    setExpansionErrors: string[];
};






export function expandFieldsWithSetsLenient(
    fields: string[],
    currentTable: SetExpansionTable,
): LenientSetExpansionResult {
    const { inclusions, exclusions } = separateInclusionsAndExclusions(fields);
    const setExpansionErrors: string[] = [];

    const expandedFields = inclusions.flatMap((inclusion) => {
        if (!inclusion.endsWith('*')) {
            return [inclusion];
        }
        try {
            return expandSetReferences([inclusion], currentTable);
        } catch (e) {
            setExpansionErrors.push(
                e instanceof Error
                    ? e.message
                    : `Failed to expand set reference "${inclusion}".`,
            );
            return [];
        }
    });

    return {
        fields: applyExclusionsAndDeduplicate(expandedFields, exclusions),
        setExpansionErrors,
    };
}











export function expandFieldsWithSets(
    fields: string[],
    currentTable: SetExpansionTable,
): string[] {
    const { fields: expandedFields, setExpansionErrors } =
        expandFieldsWithSetsLenient(fields, currentTable);
    if (setExpansionErrors.length > 0) {
        throw new CompileError(setExpansionErrors[0]);
    }
    return expandedFields;
}
