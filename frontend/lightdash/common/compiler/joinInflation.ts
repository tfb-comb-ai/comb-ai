// @ts-nocheck
import { intersection } from 'lodash';
import { CompileError } from '../types/errors';
import {
    InlineErrorType,
    JoinRelationship,
    type CompiledExploreJoin,
    type CompiledTable,
    type Explore,
} from '../types/explore';
import { MetricType } from '../types/field';
import { type NestedTableProvenance } from '../types/table';
import { parseAllReferences } from './exploreCompiler';

export type FindTablesWithMetricInflationArgs = {
    tables: {
        [tableName: string]: Pick<CompiledTable, 'primaryKey'> & {
            nestedFrom?: Pick<
                NestedTableProvenance,
                'parentTable' | 'columnPath'
            >;
        };
    };

    possibleJoins: Explore['joinedTables'];
    baseTable: Explore['baseTable'];

    joinedTables: Set<string>;
    warnings?: Explore['warnings'];
};




export const getJoinedTables = (
    explore: Explore,
    tableNames: string[],
): string[] => {
    if (tableNames.length === 0) {
        return [];
    }
    const allNewReferences = explore.joinedTables.reduce<string[]>(
        (sum, joinedTable) => {
            if (tableNames.includes(joinedTable.table)) {
                const joinTableReferences =
                    joinedTable.tablesReferences ||
                    parseAllReferences(

                        joinedTable.sqlOn,
                        joinedTable.table,
                    ).map(({ refTable }) => refTable);

                const newReferencesInJoin = joinTableReferences.reduce<
                    string[]
                >(
                    (acc, refTable) =>
                        !tableNames.includes(refTable)
                            ? [...acc, refTable]
                            : acc,
                    [],
                );
                return [...sum, ...newReferencesInJoin];
            }
            return sum;
        },
        [],
    );
    return [...allNewReferences, ...getJoinedTables(explore, allNewReferences)];
};




export const isInflationProofMetric = (metricType: MetricType): boolean =>
    [
        MetricType.COUNT_DISTINCT,
        MetricType.SUM_DISTINCT,
        MetricType.AVERAGE_DISTINCT,
        MetricType.MIN,
        MetricType.MAX,
    ].includes(metricType);

const findTablesWithInflationFromJoin = (join: CompiledExploreJoin) => {
    const tablesWithInflation = new Set<string>();
    if (!join.tablesReferences) {

        return tablesWithInflation;
    }
    if (join.relationship === JoinRelationship.ONE_TO_MANY) {

        const joinFrom = join.tablesReferences.filter(
            (table) => table !== join.table,
        );
        joinFrom.forEach(tablesWithInflation.add.bind(tablesWithInflation));
    } else if (join.relationship === JoinRelationship.MANY_TO_ONE) {

        tablesWithInflation.add(join.table);
    }

    return tablesWithInflation;
};

const findChainedOneToOneTableJoins = ({
    tables,
    possibleJoins,
}: {
    tables: Set<string>;
    possibleJoins: CompiledExploreJoin[];
}) => {
    const result = new Set<string>();

    const visited = new Set<string>();

    const findReferences = (currentTables: Set<string>) => {
        const newTables = new Set<string>();

        for (const tableName of currentTables) {
            if (!visited.has(tableName)) {
                visited.add(tableName);
                possibleJoins.forEach((join) => {
                    if (
                        join.tablesReferences &&
                        join.tablesReferences.includes(tableName) &&
                        (!join.relationship ||
                            join.relationship === JoinRelationship.ONE_TO_ONE)
                    ) {
                        join.tablesReferences.forEach((from) => {
                            if (!result.has(from)) {
                                result.add(from);
                                newTables.add(from);
                            }
                        });
                    }
                });
            }
        }


        if (newTables.size > 0) {
            findReferences(newTables);
        }
    };

    findReferences(tables);
    return result;
};

export const findTablesWithMetricInflation = ({
    baseTable,
    joinedTables,
    possibleJoins,
    tables,
    warnings,
}: FindTablesWithMetricInflationArgs): {
    tablesWithMetricInflation: Set<string>;
    joinWithoutRelationship: Set<string>;
    tablesWithoutPrimaryKey: Set<string>;
} => {
    const tablesWithMetricInflation = new Set<string>();
    const joinWithoutRelationship = new Set<string>();
    const tablesWithoutPrimaryKey = new Set<string>();

    const missingJoin = [...joinedTables].find(
        (table) =>
            table !== baseTable &&
            !possibleJoins.some((join) => join.table === table),
    );
    if (missingJoin) {
        const joinWarnings = (warnings ?? []).filter(
            ({ type }) =>
                type === InlineErrorType.MISSING_TABLE ||
                type === InlineErrorType.SKIPPED_JOIN,
        );
        throw new CompileError(
            `Join "${missingJoin}" is not available for base table "${baseTable}". Check the model's compilation warnings and the project's tags/selector, then refresh the project.${
                joinWarnings.length > 0
                    ? ` Join compilation warnings: ${joinWarnings.map(({ message }) => message).join(' ')}`
                    : ''
            }`,
        );
    }


    const hasManyToManyJoin = Array.from(joinedTables).some((joinedTable) => {
        if (joinedTable === baseTable) return false;

        const join = possibleJoins.find(
            (possibleJoin) => possibleJoin.table === joinedTable,
        );
        return join?.relationship === JoinRelationship.MANY_TO_MANY;
    });


    if (hasManyToManyJoin) {
        joinedTables.forEach(
            tablesWithMetricInflation.add.bind(tablesWithMetricInflation),
        );

        tablesWithMetricInflation.add(baseTable);
    } else {
        joinedTables.forEach((joinedTable) => {
            if (
                !tables[joinedTable]?.primaryKey &&
                !tables[joinedTable]?.nestedFrom
            ) {

                tablesWithoutPrimaryKey.add(joinedTable);
            }

            if (joinedTable === baseTable) {

                return;
            }


            const join = possibleJoins.find(
                (possibleJoin) => possibleJoin.table === joinedTable,
            )!;
            if (!join.tablesReferences) {

                return;
            }
            if (!join.relationship) {

                joinWithoutRelationship.add(joinedTable);
            } else {

                const tablesWithInflationFromJoin =
                    findTablesWithInflationFromJoin(join);

                const chainedTablesWithInflation =
                    findChainedOneToOneTableJoins({
                        tables: tablesWithInflationFromJoin,
                        possibleJoins,
                    });
                const newTablesWithInflation = new Set([
                    ...tablesWithInflationFromJoin,
                    ...chainedTablesWithInflation,
                ]);
                if (
                    intersection(
                        Array.from(tablesWithMetricInflation),
                        Array.from(newTablesWithInflation),
                    ).length > 0
                ) {

                    joinedTables.forEach(
                        tablesWithMetricInflation.add.bind(
                            tablesWithMetricInflation,
                        ),
                    );
                } else {

                    newTablesWithInflation.forEach(
                        tablesWithMetricInflation.add.bind(
                            tablesWithMetricInflation,
                        ),
                    );
                }
            }
        });
    }

    return {
        tablesWithMetricInflation,
        joinWithoutRelationship,
        tablesWithoutPrimaryKey,
    };
};
