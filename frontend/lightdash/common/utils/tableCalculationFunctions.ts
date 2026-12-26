// @ts-nocheck





import type { WarehouseSqlBuilder } from '../types/warehouse';








export enum TableCalculationFunctionType {

    ROW = 'row',
    INDEX = 'index',
    OFFSET = 'offset',
    OFFSET_LIST = 'offset_list',
    LOOKUP = 'lookup',
    LIST = 'list',


    PIVOT_COLUMN = 'pivot_column',
    PIVOT_INDEX = 'pivot_index',
    PIVOT_OFFSET = 'pivot_offset',
    PIVOT_OFFSET_LIST = 'pivot_offset_list',
    PIVOT_ROW = 'pivot_row',
    PIVOT_WHERE = 'pivot_where',


    TOTAL = 'total',
    ROW_TOTAL = 'row_total',
}








export const ROW_FUNCTIONS = [
    TableCalculationFunctionType.ROW,
    TableCalculationFunctionType.INDEX,
    TableCalculationFunctionType.OFFSET,
    TableCalculationFunctionType.OFFSET_LIST,
    TableCalculationFunctionType.LOOKUP,



    TableCalculationFunctionType.LIST,
] as const;




export const PIVOT_FUNCTIONS = [
    TableCalculationFunctionType.PIVOT_COLUMN,
    TableCalculationFunctionType.PIVOT_INDEX,
    TableCalculationFunctionType.PIVOT_OFFSET,
    TableCalculationFunctionType.PIVOT_OFFSET_LIST,
    TableCalculationFunctionType.PIVOT_ROW,
    TableCalculationFunctionType.PIVOT_WHERE,
] as const;





export const AGGREGATE_FUNCTIONS = [
    TableCalculationFunctionType.TOTAL,
    TableCalculationFunctionType.ROW_TOTAL,
] as const;








interface BaseFunctionCall {
    type: TableCalculationFunctionType;
    rawSql: string;
}




export interface RowFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.ROW;

}

export interface IndexFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.INDEX;
    expression: string;
    rowIndex: number;
}

export interface OffsetFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.OFFSET;
    column: string;
    rowOffset: string;
}

export interface OffsetListFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.OFFSET_LIST;
    column: string;
    rowOffset: number;
    numValues: number;
}

export interface LookupFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.LOOKUP;
    value: string;
    lookupColumn: string;
    resultColumn: string;
}

export interface ListFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.LIST;
    values: string[];
}




export interface PivotColumnFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.PIVOT_COLUMN;

}

export interface PivotIndexFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.PIVOT_INDEX;
    expression: string;
    pivotIndex: number;
}

export interface PivotOffsetFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.PIVOT_OFFSET;
    expression: string;
    columnOffset: number;
}

export interface PivotOffsetListFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.PIVOT_OFFSET_LIST;
    expression: string;
    columnOffset: number;
    numValues: number;
}

export interface PivotRowFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.PIVOT_ROW;
    expression: string;
}

export interface PivotWhereFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.PIVOT_WHERE;
    selectExpression: string;
    valueExpression: string;
}




export interface TotalFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.TOTAL;
    expression: string;
}

export interface RowTotalFunctionCall extends BaseFunctionCall {
    type: TableCalculationFunctionType.ROW_TOTAL;
    expression: string;
}




export type TableCalculationFunctionCall =

    | RowFunctionCall
    | IndexFunctionCall
    | OffsetFunctionCall
    | OffsetListFunctionCall
    | LookupFunctionCall
    | ListFunctionCall

    | PivotColumnFunctionCall
    | PivotIndexFunctionCall
    | PivotOffsetFunctionCall
    | PivotOffsetListFunctionCall
    | PivotRowFunctionCall
    | PivotWhereFunctionCall

    | TotalFunctionCall
    | RowTotalFunctionCall;








export function parseTableCalculationFunctions(
    sql: string,
): TableCalculationFunctionCall[] {
    const functions: TableCalculationFunctionCall[] = [];
    let match;


    const pivotOffsetRegex = /pivot_offset\s*\(/gi;
    match = pivotOffsetRegex.exec(sql);
    while (match !== null) {
        const startIdx = match.index;
        const argsStart = match.index + match[0].length;


        let parenCount = 1;
        let endIdx = -1;
        let commaIdx = -1;

        for (let i = argsStart; i < sql.length; i += 1) {
            if (sql[i] === '(') {
                parenCount += 1;
            } else if (sql[i] === ')') {
                parenCount -= 1;
                if (parenCount === 0) {
                    endIdx = i;
                    break;
                }
            } else if (sql[i] === ',' && parenCount === 1 && commaIdx === -1) {

                commaIdx = i;
            }
        }

        if (endIdx !== -1 && commaIdx !== -1) {
            const expression = sql.slice(argsStart, commaIdx).trim();
            const offsetStr = sql.slice(commaIdx + 1, endIdx).trim();
            const columnOffset = parseInt(offsetStr, 10);

            if (!Number.isNaN(columnOffset)) {
                functions.push({
                    type: TableCalculationFunctionType.PIVOT_OFFSET,
                    expression,
                    columnOffset,
                    rawSql: sql.slice(startIdx, endIdx + 1),
                });
            }
        }

        match = pivotOffsetRegex.exec(sql);
    }


    const pivotColumnRegex = /pivot_column\s*\(\s*\)/gi;
    match = pivotColumnRegex.exec(sql);
    while (match !== null) {
        functions.push({
            type: TableCalculationFunctionType.PIVOT_COLUMN,
            rawSql: match[0],
        });
        match = pivotColumnRegex.exec(sql);
    }


    const pivotIndexRegex = /pivot_index\s*\(/gi;
    match = pivotIndexRegex.exec(sql);
    while (match !== null) {
        const startIdx = match.index;
        const argsStart = match.index + match[0].length;


        let parenCount = 1;
        let endIdx = -1;
        let commaIdx = -1;

        for (let i = argsStart; i < sql.length; i += 1) {
            if (sql[i] === '(') {
                parenCount += 1;
            } else if (sql[i] === ')') {
                parenCount -= 1;
                if (parenCount === 0) {
                    endIdx = i;
                    break;
                }
            } else if (sql[i] === ',' && parenCount === 1 && commaIdx === -1) {

                commaIdx = i;
            }
        }

        if (endIdx !== -1 && commaIdx !== -1) {
            const expression = sql.slice(argsStart, commaIdx).trim();
            const indexStr = sql.slice(commaIdx + 1, endIdx).trim();
            const pivotIndex = parseInt(indexStr, 10);

            if (!Number.isNaN(pivotIndex)) {
                functions.push({
                    type: TableCalculationFunctionType.PIVOT_INDEX,
                    expression,
                    pivotIndex,
                    rawSql: sql.slice(startIdx, endIdx + 1),
                });
            }
        }

        match = pivotIndexRegex.exec(sql);
    }



    const pivotWhereRegex = /pivot_where\s*\(/gi;
    let pivotMatch = pivotWhereRegex.exec(sql);
    while (pivotMatch !== null) {
        const startIdx = pivotMatch.index + pivotMatch[0].length;
        let parenCount = 1;
        let commaIdx = -1;
        let endIdx = -1;


        for (let i = startIdx; i < sql.length; i += 1) {
            if (sql[i] === '(') {
                parenCount += 1;
            } else if (sql[i] === ')') {
                parenCount -= 1;
                if (parenCount === 0) {
                    endIdx = i;
                    break;
                }
            } else if (sql[i] === ',' && parenCount === 1 && commaIdx === -1) {
                commaIdx = i;
            }
        }

        if (commaIdx !== -1 && endIdx !== -1) {
            const selectExpression = sql.slice(startIdx, commaIdx).trim();
            const valueExpression = sql.slice(commaIdx + 1, endIdx).trim();
            const rawSql = sql.slice(pivotMatch.index, endIdx + 1);

            functions.push({
                type: TableCalculationFunctionType.PIVOT_WHERE,
                selectExpression,
                valueExpression,
                rawSql,
            });
        }

        pivotMatch = pivotWhereRegex.exec(sql);
    }


    const pivotOffsetListRegex =
        /pivot_offset_list\s*\(\s*([^,()]+(?:\([^)]*\))?[^,()]*)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*\)/gi;
    match = pivotOffsetListRegex.exec(sql);
    while (match !== null) {
        functions.push({
            type: TableCalculationFunctionType.PIVOT_OFFSET_LIST,
            expression: match[1].trim(),
            columnOffset: parseInt(match[2], 10),
            numValues: parseInt(match[3], 10),
            rawSql: match[0],
        });
        match = pivotOffsetListRegex.exec(sql);
    }


    const pivotRowRegex =
        /pivot_row\s*\(\s*([^()]+(?:\([^)]*\))?[^()]*)\s*\)/gi;
    match = pivotRowRegex.exec(sql);
    while (match !== null) {
        functions.push({
            type: TableCalculationFunctionType.PIVOT_ROW,
            expression: match[1].trim(),
            rawSql: match[0],
        });
        match = pivotRowRegex.exec(sql);
    }





    const rowTotalStartRegex = /\brow_total\s*\(/gi;
    let rowTotalMatch = rowTotalStartRegex.exec(sql);
    while (rowTotalMatch !== null) {
        const argsStart = rowTotalMatch.index + rowTotalMatch[0].length;
        let parenCount = 1;
        let endIdx = -1;

        for (let i = argsStart; i < sql.length; i += 1) {
            if (sql[i] === '(') {
                parenCount += 1;
            } else if (sql[i] === ')') {
                parenCount -= 1;
                if (parenCount === 0) {
                    endIdx = i;
                    break;
                }
            }
        }

        if (endIdx !== -1) {
            const expression = sql.slice(argsStart, endIdx).trim();
            functions.push({
                type: TableCalculationFunctionType.ROW_TOTAL,
                expression,
                rawSql: sql.slice(rowTotalMatch.index, endIdx + 1),
            });
        }
        rowTotalMatch = rowTotalStartRegex.exec(sql);
    }


    const totalStartRegex = /\btotal\s*\(/gi;
    let totalMatch = totalStartRegex.exec(sql);
    while (totalMatch !== null) {

        const startIdx = totalMatch.index;
        const beforeMatch = sql.slice(Math.max(0, startIdx - 4), startIdx);
        if (!beforeMatch.endsWith('row_')) {
            const argsStart = startIdx + totalMatch[0].length;
            let parenCount = 1;
            let endIdx = -1;

            for (let i = argsStart; i < sql.length; i += 1) {
                if (sql[i] === '(') {
                    parenCount += 1;
                } else if (sql[i] === ')') {
                    parenCount -= 1;
                    if (parenCount === 0) {
                        endIdx = i;
                        break;
                    }
                }
            }

            if (endIdx !== -1) {
                const expression = sql.slice(argsStart, endIdx).trim();
                functions.push({
                    type: TableCalculationFunctionType.TOTAL,
                    expression,
                    rawSql: sql.slice(startIdx, endIdx + 1),
                });
            }
        }
        totalMatch = totalStartRegex.exec(sql);
    }


    const rowRegex = /row\s*\(\s*\)/gi;
    match = rowRegex.exec(sql);
    while (match !== null) {
        functions.push({
            type: TableCalculationFunctionType.ROW,
            rawSql: match[0],
        });
        match = rowRegex.exec(sql);
    }



    const offsetRegex = /\boffset\(/gi;
    match = offsetRegex.exec(sql);
    while (match !== null) {
        const startIdx = match.index;


        let parenDepth = 1;
        let i = startIdx + match[0].length;
        const argStart = i;
        let firstArgEnd = -1;
        let secondArgStart = -1;

        while (i < sql.length && parenDepth > 0) {
            if (sql[i] === '(') {
                parenDepth += 1;
            } else if (sql[i] === ')') {
                parenDepth -= 1;
            } else if (
                sql[i] === ',' &&
                parenDepth === 1 &&
                firstArgEnd === -1
            ) {
                firstArgEnd = i;
                secondArgStart = i + 1;
            }
            i += 1;
        }

        if (firstArgEnd !== -1 && parenDepth === 0) {
            const column = sql.slice(argStart, firstArgEnd).trim();
            const rowOffset = sql.slice(secondArgStart, i - 1).trim();
            const rawSql = sql.slice(startIdx, i);

            functions.push({
                type: TableCalculationFunctionType.OFFSET,
                column,
                rowOffset,
                rawSql,
            });
        }
        match = offsetRegex.exec(sql);
    }


    const indexRegex =
        /\bindex\s*\(\s*([^,()]+(?:\([^)]*\))?[^,()]*)\s*,\s*(\d+)\s*\)/gi;
    match = indexRegex.exec(sql);
    while (match !== null) {

        const startIdx = match.index;
        const beforeMatch = sql.slice(Math.max(0, startIdx - 6), startIdx);
        if (!beforeMatch.endsWith('pivot_')) {
            functions.push({
                type: TableCalculationFunctionType.INDEX,
                expression: match[1].trim(),
                rowIndex: parseInt(match[2], 10),
                rawSql: match[0],
            });
        }
        match = indexRegex.exec(sql);
    }


    const offsetListRegex =
        /\boffset_list\s*\(\s*([^,()]+(?:\([^)]*\))?[^,()]*)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*\)/gi;
    match = offsetListRegex.exec(sql);
    while (match !== null) {
        const startIdx = match.index;
        const beforeMatch = sql.slice(Math.max(0, startIdx - 6), startIdx);
        if (!beforeMatch.endsWith('pivot_')) {
            functions.push({
                type: TableCalculationFunctionType.OFFSET_LIST,
                column: match[1].trim(),
                rowOffset: parseInt(match[2], 10),
                numValues: parseInt(match[3], 10),
                rawSql: match[0],
            });
        }
        match = offsetListRegex.exec(sql);
    }



    const listStartRegex = /\blist\s*\(/gi;
    let listMatch = listStartRegex.exec(sql);
    while (listMatch !== null) {

        const startIdx = listMatch.index;
        const beforeMatch = sql.slice(Math.max(0, startIdx - 7), startIdx);
        if (!beforeMatch.endsWith('offset_')) {
            const argsStart = startIdx + listMatch[0].length;
            let parenCount = 1;
            let endIdx = -1;

            for (let i = argsStart; i < sql.length; i += 1) {
                if (sql[i] === '(') {
                    parenCount += 1;
                } else if (sql[i] === ')') {
                    parenCount -= 1;
                    if (parenCount === 0) {
                        endIdx = i;
                        break;
                    }
                }
            }

            if (endIdx !== -1) {
                const argsStr = sql.slice(argsStart, endIdx);



                const values: string[] = [];
                let depth = 0;
                let lastSplit = 0;
                for (let i = 0; i < argsStr.length; i += 1) {
                    if (argsStr[i] === '(') depth += 1;
                    else if (argsStr[i] === ')') depth -= 1;
                    else if (argsStr[i] === ',' && depth === 0) {
                        values.push(argsStr.slice(lastSplit, i).trim());
                        lastSplit = i + 1;
                    }
                }
                values.push(argsStr.slice(lastSplit).trim());

                functions.push({
                    type: TableCalculationFunctionType.LIST,
                    values: values.filter((v) => v.length > 0),
                    rawSql: sql.slice(startIdx, endIdx + 1),
                });
            }
        }
        listMatch = listStartRegex.exec(sql);
    }


    const lookupRegex =
        /\blookup\s*\(\s*([^,()]+(?:\([^)]*\))?[^,()]*)\s*,\s*([^,()]+(?:\([^)]*\))?[^,()]*)\s*,\s*([^,()]+(?:\([^)]*\))?[^,()]*)\s*\)/gi;
    match = lookupRegex.exec(sql);
    while (match !== null) {
        functions.push({
            type: TableCalculationFunctionType.LOOKUP,
            value: match[1].trim(),
            lookupColumn: match[2].trim(),
            resultColumn: match[3].trim(),
            rawSql: match[0],
        });
        match = lookupRegex.exec(sql);
    }


    functions.sort((a, b) => {
        const posA = sql.indexOf(a.rawSql);
        const posB = sql.indexOf(b.rawSql);
        return posB - posA;
    });

    return functions;
}







export function isPivotFunction(type: TableCalculationFunctionType): boolean {
    return (
        PIVOT_FUNCTIONS as readonly TableCalculationFunctionType[]
    ).includes(type);
}







export function isRowFunction(type: TableCalculationFunctionType): boolean {
    return (ROW_FUNCTIONS as readonly TableCalculationFunctionType[]).includes(
        type,
    );
}






export function hasPivotFunctions(
    functions: TableCalculationFunctionCall[],
): boolean {
    return functions.some((f) => isPivotFunction(f.type));
}






export function hasRowFunctions(
    functions: TableCalculationFunctionCall[],
): boolean {
    return functions.some((f) => isRowFunction(f.type));
}










export function buildTotalFieldRegex(quoteChar?: string): {
    totalRegex: RegExp;
    rowTotalRegex: RegExp;
} {
    const q = quoteChar
        ? quoteChar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        : `"'\``;
    const fieldGroup = `[^${q}]+`;
    return {
        totalRegex: new RegExp(
            `\\btotal\\s*\\(\\s*[${q}](${fieldGroup})[${q}]\\s*\\)`,
            'gi',
        ),
        rowTotalRegex: new RegExp(
            `\\brow_total\\s*\\(\\s*[${q}](${fieldGroup})[${q}]\\s*\\)`,
            'gi',
        ),
    };
}









export function extractTotalReferences(
    compiledTableCalcs: {
        compiledSql: string;
    }[],
): {
    totalFields: string[];
    rowTotalFields: string[];
} {
    const totalFields = new Set<string>();
    const rowTotalFields = new Set<string>();

    const { totalRegex, rowTotalRegex } = buildTotalFieldRegex();

    for (const tc of compiledTableCalcs) {
        let m;

        rowTotalRegex.lastIndex = 0;
        m = rowTotalRegex.exec(tc.compiledSql);
        while (m !== null) {
            rowTotalFields.add(m[1]);
            m = rowTotalRegex.exec(tc.compiledSql);
        }


        totalRegex.lastIndex = 0;
        m = totalRegex.exec(tc.compiledSql);
        while (m !== null) {
            const startIdx = m.index;
            const before = tc.compiledSql.slice(
                Math.max(0, startIdx - 4),
                startIdx,
            );
            if (!before.endsWith('row_')) {
                totalFields.add(m[1]);
            }
            m = totalRegex.exec(tc.compiledSql);
        }
    }

    return {
        totalFields: [...totalFields],
        rowTotalFields: [...rowTotalFields],
    };
}








export class TableCalculationFunctionCompiler {
    constructor(private warehouseSqlBuilder: WarehouseSqlBuilder) {}








    compileFunctions(
        sql: string,
        functions: TableCalculationFunctionCall[],
        orderByClause?: string,
    ): string {
        let processedSql = sql;

        for (const func of functions) {
            switch (func.type) {
                case TableCalculationFunctionType.PIVOT_OFFSET: {
                    const pivotOffsetFunc = func as PivotOffsetFunctionCall;
                    const compiled = this.compilePivotOffset(
                        pivotOffsetFunc.expression,
                        pivotOffsetFunc.columnOffset,
                    );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.PIVOT_COLUMN: {
                    const compiled = this.compilePivotColumn();
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.PIVOT_INDEX: {
                    const pivotIndexFunc = func as PivotIndexFunctionCall;
                    const compiled = this.compilePivotIndex(
                        pivotIndexFunc.expression,
                        pivotIndexFunc.pivotIndex,
                    );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.PIVOT_WHERE: {
                    const pivotWhereFunc = func as PivotWhereFunctionCall;
                    const compiled = this.compilePivotWhere(
                        pivotWhereFunc.selectExpression,
                        pivotWhereFunc.valueExpression,
                    );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.PIVOT_OFFSET_LIST: {
                    const pivotOffsetListFunc =
                        func as PivotOffsetListFunctionCall;
                    const compiled = this.compilePivotOffsetList(
                        pivotOffsetListFunc.expression,
                        pivotOffsetListFunc.columnOffset,
                        pivotOffsetListFunc.numValues,
                    );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.PIVOT_ROW: {
                    const pivotRowFunc = func as PivotRowFunctionCall;
                    const compiled = this.compilePivotRow(
                        pivotRowFunc.expression,
                    );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.ROW: {
                    const compiled =
                        TableCalculationFunctionCompiler.compileRow(
                            orderByClause,
                        );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.OFFSET: {
                    const offsetFunc = func as OffsetFunctionCall;
                    const compiled =
                        TableCalculationFunctionCompiler.compileOffset(
                            offsetFunc.column,
                            offsetFunc.rowOffset,
                            orderByClause,
                        );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.INDEX: {
                    const indexFunc = func as IndexFunctionCall;
                    const compiled =
                        TableCalculationFunctionCompiler.compileIndex(
                            indexFunc.expression,
                            indexFunc.rowIndex,
                            orderByClause,
                        );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.OFFSET_LIST: {
                    const offsetListFunc = func as OffsetListFunctionCall;
                    const compiled = this.compileOffsetList(
                        offsetListFunc.column,
                        offsetListFunc.rowOffset,
                        offsetListFunc.numValues,
                        orderByClause,
                    );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.LIST: {
                    const listFunc = func as ListFunctionCall;
                    const compiled = this.compileList(listFunc.values);
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                case TableCalculationFunctionType.LOOKUP: {
                    const lookupFunc = func as LookupFunctionCall;
                    const compiled =
                        TableCalculationFunctionCompiler.compileLookup(
                            lookupFunc.value,
                            lookupFunc.lookupColumn,
                            lookupFunc.resultColumn,
                        );
                    processedSql = processedSql.replace(func.rawSql, compiled);
                    break;
                }
                default:

                    break;
            }
        }

        return processedSql;
    }












    private compilePivotOffset(
        expression: string,
        columnOffset: number,
    ): string {
        const q = this.warehouseSqlBuilder.getFieldQuoteChar();

        if (columnOffset === 0) {

            return expression;
        }

        const windowFunction = columnOffset < 0 ? 'LAG' : 'LEAD';
        const offsetValue = Math.abs(columnOffset);



        const windowClause = `OVER (PARTITION BY ${q}row_index${q} ORDER BY ${q}column_index${q})`;




        return `CASE WHEN ${windowFunction}(${q}column_index${q}, ${offsetValue}) ${windowClause} = ${q}column_index${q} + (${columnOffset}) THEN ${windowFunction}(${expression}, ${offsetValue}) ${windowClause} ELSE NULL END`;
    }






    private compilePivotColumn(): string {
        const q = this.warehouseSqlBuilder.getFieldQuoteChar();
        return `${q}column_index${q}`;
    }









    private compilePivotIndex(expression: string, pivotIndex: number): string {
        const q = this.warehouseSqlBuilder.getFieldQuoteChar();




        return `MAX(CASE WHEN ${q}column_index${q} = ${pivotIndex} THEN ${expression} ELSE NULL END) OVER (PARTITION BY ${q}row_index${q})`;
    }









    private compilePivotWhere(
        selectExpression: string,
        valueExpression: string,
    ): string {
        const q = this.warehouseSqlBuilder.getFieldQuoteChar();



        return `MAX(CASE WHEN ${q}column_index${q} = (SELECT MIN(${q}column_index${q}) FROM (SELECT ${q}column_index${q}, ${selectExpression} AS condition FROM DUAL) WHERE condition = TRUE) THEN ${valueExpression} ELSE NULL END) OVER (PARTITION BY ${q}row_index${q})`;
    }









    private compilePivotOffsetList(
        expression: string,
        columnOffset: number,
        numValues: number,
    ): string {
        const q = this.warehouseSqlBuilder.getFieldQuoteChar();


        const arrayElements: string[] = [];

        for (let i = 0; i < numValues; i += 1) {
            const offset = columnOffset + i;

            if (offset === 0) {

                arrayElements.push(expression);
            } else {

                const windowFunction = offset < 0 ? 'LAG' : 'LEAD';
                const offsetValue = Math.abs(offset);
                const windowClause = `OVER (PARTITION BY ${q}row_index${q} ORDER BY ${q}column_index${q})`;




                arrayElements.push(
                    `CASE WHEN ${windowFunction}(${q}column_index${q}, ${offsetValue}) ${windowClause} = ${q}column_index${q} + (${offset}) THEN ${windowFunction}(${expression}, ${offsetValue}) ${windowClause} ELSE NULL END`,
                );
            }
        }


        return this.warehouseSqlBuilder.buildArray(arrayElements);
    }







    private compilePivotRow(expression: string): string {
        const q = this.warehouseSqlBuilder.getFieldQuoteChar();



        const baseAgg = this.warehouseSqlBuilder.buildArrayAgg(expression);
        return `${baseAgg} OVER (PARTITION BY ${q}row_index${q} ORDER BY ${q}column_index${q} ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)`;
    }





    private static buildOrderByWindow(orderByClause?: string): string {
        return orderByClause ? `OVER (ORDER BY ${orderByClause})` : 'OVER ()';
    }

    private static compileRow(orderByClause?: string): string {
        return `ROW_NUMBER() ${TableCalculationFunctionCompiler.buildOrderByWindow(orderByClause)}`;
    }

    private static compileOffset(
        column: string,
        rowOffset: string,
        orderByClause?: string,
    ): string {

        const offsetNum = parseInt(rowOffset, 10);



        const effectiveOrderBy = orderByClause ?? column;

        if (!Number.isNaN(offsetNum)) {

            if (offsetNum === 0) {
                return column;
            }
            const windowFunction = offsetNum < 0 ? 'LAG' : 'LEAD';
            const offsetValue = Math.abs(offsetNum);
            return `${windowFunction}(${column}, ${offsetValue}) ${TableCalculationFunctionCompiler.buildOrderByWindow(effectiveOrderBy)}`;
        }



        return `LAG(${column}, ${rowOffset}) ${TableCalculationFunctionCompiler.buildOrderByWindow(effectiveOrderBy)}`;
    }

    private static compileIndex(
        expression: string,
        rowIndex: number,
        orderByClause?: string,
    ): string {
        if (rowIndex < 1) {
            throw new Error(
                `index() rowIndex must be >= 1 (got ${rowIndex}). NTH_VALUE is 1-based.`,
            );
        }
        const window = orderByClause
            ? `OVER (ORDER BY ${orderByClause} ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)`
            : 'OVER (ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)';
        return `NTH_VALUE(${expression}, ${rowIndex}) ${window}`;
    }

    private compileOffsetList(
        column: string,
        rowOffset: number,
        numValues: number,
        orderByClause?: string,
    ): string {
        const arrayElements: string[] = [];

        for (let i = 0; i < numValues; i += 1) {
            const offset = rowOffset + i;

            if (offset === 0) {
                arrayElements.push(column);
            } else {
                const windowFunction = offset < 0 ? 'LAG' : 'LEAD';
                const offsetValue = Math.abs(offset);
                arrayElements.push(
                    `${windowFunction}(${column}, ${offsetValue}) ${TableCalculationFunctionCompiler.buildOrderByWindow(orderByClause)}`,
                );
            }
        }

        return this.warehouseSqlBuilder.buildArray(arrayElements);
    }

    private compileList(values: string[]): string {
        return this.warehouseSqlBuilder.buildArray(values);
    }

    private static compileLookup(
        value: string,
        lookupColumn: string,
        resultColumn: string,
    ): string {



        return `MAX(CASE WHEN ${lookupColumn} = ${value} THEN ${resultColumn} ELSE NULL END) OVER ()`;
    }
}
