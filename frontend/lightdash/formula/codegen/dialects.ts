// @ts-nocheck
import type { DateUnit, Dialect, StringLiteralNode, WeekDay } from '../types';












export interface DialectConfig {
    quoteIdentifier: (name: string) => string;
    generateStringLiteral?: (node: StringLiteralNode) => string;
    generateModulo?: (left: string, right: string) => string;






    generateDivision?: (left: string, right: string) => string;
    generateConcat?: (args: string[]) => string;

    generateSubstring?: (text: string, start: string, length: string) => string;

    generateLeft?: (text: string, count: string) => string;
    generateRight?: (text: string, count: string) => string;





    generateSplitPart?: (text: string, delimiter: string, n: string) => string;




    generateStrpos?: (text: string, substring: string) => string;




    generateStartsWith?: (text: string, prefix: string) => string;
    generateLagLead?: (ctx: LagLeadContext) => string;







    generateAvg?: (arg: string) => string;


    generateRound?: (value: string, digits?: string) => string;

    generateLastDay?: (arg: string) => string;





    generateDateTrunc?: (
        unit: DateUnit,
        arg: string,
        weekStartDay: WeekDay,
    ) => string;






    generateDateAdd?: (unit: DateUnit, date: string, n: string) => string;






    generateDateDiff?: (unit: DateUnit, start: string, end: string) => string;
}















interface LagLeadContext {
    sqlFunc: 'LAG' | 'LEAD';
    args: string[];
    emitWindow: (
        sqlFunc: string,
        funcArgs: string[],
        frameClause?: string,
    ) => string;
}



const doubleQuoteIdentifier = (name: string): string =>
    `"${name.replace(/"/g, '""')}"`;



const backslashEscapedStringLiteral = (node: StringLiteralNode): string => {
    const escaped = node.value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return `'${escaped}'`;
};








const ansiQuoteWithEscapedBackslashesStringLiteral = (
    node: StringLiteralNode,
): string => {
    const escaped = node.value.replace(/\\/g, '\\\\').replace(/'/g, "''");
    return `'${escaped}'`;
};






const ansiSingleQuoteDoubleStringLiteral = (
    node: StringLiteralNode,
): string => {
    const escaped = node.value.replace(/'/g, "''");
    return `'${escaped}'`;
};

const infixPercentModulo = (left: string, right: string): string =>
    `(${left} % ${right})`;


















const postgresStyleAvg = (arg: string): string =>
    `AVG(${arg}::DOUBLE PRECISION)`;









const postgresStyleConcat = (args: string[]): string =>
    `(${args.join(' || ')})`;







const postgresStyleRound = (value: string, digits?: string): string =>
    digits !== undefined
        ? `ROUND((${value})::numeric, ${digits})`
        : `ROUND(${value})`;









const postgresStyleDivision = (left: string, right: string): string =>
    `((${left})::numeric / NULLIF(${right}, 0))`;



const postgresStyleDateTrunc = (unit: DateUnit, arg: string): string =>
    `DATE_TRUNC('${unit}', ${arg})`;



const postgresStyleLastDay = (arg: string): string =>
    `CAST(${postgresStyleDateTrunc(
        'month',
        arg,
    )} + INTERVAL '1 month' - INTERVAL '1 day' AS DATE)`;

const POSTGRES_CONFIG: DialectConfig = {
    quoteIdentifier: doubleQuoteIdentifier,
    generateModulo: infixPercentModulo,
    generateDivision: postgresStyleDivision,
    generateAvg: postgresStyleAvg,
    generateConcat: postgresStyleConcat,
    generateRound: postgresStyleRound,
    generateLastDay: postgresStyleLastDay,



};























const REDSHIFT_CONFIG: DialectConfig = {
    ...POSTGRES_CONFIG,
    generateStringLiteral: ansiQuoteWithEscapedBackslashesStringLiteral,





    generateRound: (value, digits) =>
        digits !== undefined
            ? `ROUND((${value})::numeric(38, 10), ${digits})`
            : `ROUND(${value})`,





    generateDivision: (left, right) =>
        `((${left})::numeric(38, 10) / NULLIF(${right}, 0))`,
    generateLagLead: ({ sqlFunc, args, emitWindow }) => {
        if (args.length >= 3) {
            const [value, offset, defaultValue] = args;
            return `COALESCE(${emitWindow(sqlFunc, [
                value,
                offset,
            ])}, ${defaultValue})`;
        }
        return emitWindow(sqlFunc, args);
    },
    generateLastDay: (arg) => `LAST_DAY(${arg})`,
    generateDateAdd: (unit, date, n) =>
        `DATEADD(${SQL_DATE_UNIT_IDENTIFIERS[unit]}, ${n}, ${date})`,
    generateDateDiff: (unit, start, end) =>
        `DATEDIFF(${SQL_DATE_UNIT_IDENTIFIERS[unit]}, ${start}, ${end})`,




    generateStartsWith: (text, prefix) =>
        `(LEFT(${text}, LENGTH(${prefix})) = ${prefix})`,
};




const SNOWFLAKE_CONFIG: DialectConfig = {
    quoteIdentifier: doubleQuoteIdentifier,




    generateStringLiteral: ansiQuoteWithEscapedBackslashesStringLiteral,
    generateDateAdd: (unit, date, n) =>
        `DATEADD(${SQL_DATE_UNIT_IDENTIFIERS[unit]}, ${n}, ${date})`,
    generateDateDiff: (unit, start, end) =>
        `DATEDIFF(${SQL_DATE_UNIT_IDENTIFIERS[unit]}, ${start}, ${end})`,


    generateStrpos: (text, substring) => `POSITION(${substring}, ${text})`,

    generateStartsWith: (text, prefix) => `STARTSWITH(${text}, ${prefix})`,
};

const DUCKDB_CONFIG: DialectConfig = {
    quoteIdentifier: doubleQuoteIdentifier,
    // SHUZI-PATCH
    generateDivision: (left, right) => `shuzi_div(${left}, ${right})`, // SHUZI-PATCH
    generateModulo: infixPercentModulo,




    generateConcat: postgresStyleConcat,


    generateDateDiff: (unit, start, end) =>
        `date_diff('${unit}', ${start}, ${end})`,
};






const SQL_DATE_UNIT_IDENTIFIERS: Record<DateUnit, string> = {
    day: 'DAY',
    week: 'WEEK',
    month: 'MONTH',
    quarter: 'QUARTER',
    year: 'YEAR',
};
const BIGQUERY_WEEK_DAY_NAMES: Record<WeekDay, string> = {
    0: 'MONDAY',
    1: 'TUESDAY',
    2: 'WEDNESDAY',
    3: 'THURSDAY',
    4: 'FRIDAY',
    5: 'SATURDAY',
    6: 'SUNDAY',
};

const BIGQUERY_CONFIG: DialectConfig = {



    quoteIdentifier: (name) =>
        `\`${name.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``,
    generateStringLiteral: backslashEscapedStringLiteral,


    generateModulo: (left, right) =>
        `MOD(CAST(${left} AS NUMERIC), CAST(${right} AS NUMERIC))`,
    generateDateTrunc: (unit, arg, weekStartDay) => {
        if (unit === 'week') {
            return `DATE_TRUNC(${arg}, WEEK(${BIGQUERY_WEEK_DAY_NAMES[weekStartDay]}))`;
        }
        return `DATE_TRUNC(${arg}, ${SQL_DATE_UNIT_IDENTIFIERS[unit]})`;
    },
    generateDateAdd: (unit, date, n) =>
        `DATE_ADD(${date}, INTERVAL ${n} ${SQL_DATE_UNIT_IDENTIFIERS[unit]})`,


    generateDateDiff: (unit, start, end) =>
        `DATE_DIFF(${end}, ${start}, ${SQL_DATE_UNIT_IDENTIFIERS[unit]})`,

    generateSubstring: (text, start, length) =>
        `SUBSTR(${text}, ${start}, ${length})`,





    generateSplitPart: (text, delimiter, n) =>
        `IFNULL(SPLIT(${text}, ${delimiter})[SAFE_OFFSET((${n}) - 1)], '')`,
};





const DATABRICKS_DATE_ADD: Record<DateUnit, (d: string, n: string) => string> =
    {
        day: (d, n) => `DATE_ADD(${d}, ${n})`,
        week: (d, n) => `DATE_ADD(${d}, (${n}) * 7)`,
        month: (d, n) => `ADD_MONTHS(${d}, ${n})`,
        quarter: (d, n) => `ADD_MONTHS(${d}, (${n}) * 3)`,
        year: (d, n) => `ADD_MONTHS(${d}, (${n}) * 12)`,
    };

const DATABRICKS_CONFIG: DialectConfig = {



    quoteIdentifier: (name) => `\`${name.replace(/`/g, '``')}\``,


    generateStringLiteral: backslashEscapedStringLiteral,





    generateDateTrunc: (unit, arg, weekStartDay) => {
        if (unit === 'week' && weekStartDay !== 0) {
            return `DATEADD(DAY, ${weekStartDay}, DATE_TRUNC('week', DATEADD(DAY, -${weekStartDay}, ${arg})))`;
        }
        return `DATE_TRUNC('${unit}', ${arg})`;
    },
    generateDateAdd: (unit, date, n) => DATABRICKS_DATE_ADD[unit](date, n),


    generateDateDiff: (unit, start, end) =>
        `DATEDIFF(${SQL_DATE_UNIT_IDENTIFIERS[unit]}, ${start}, ${end})`,

    generateStrpos: (text, substring) => `INSTR(${text}, ${substring})`,

    generateStartsWith: (text, prefix) => `STARTSWITH(${text}, ${prefix})`,
};
























const CLICKHOUSE_START_OF: Record<DateUnit, string> = {
    day: 'toStartOfDay',
    week: 'toStartOfWeek',
    month: 'toStartOfMonth',
    quarter: 'toStartOfQuarter',
    year: 'toStartOfYear',
};


const CLICKHOUSE_ADD: Record<DateUnit, string> = {
    day: 'addDays',
    week: 'addWeeks',
    month: 'addMonths',
    quarter: 'addQuarters',
    year: 'addYears',
};

const CLICKHOUSE_CONFIG: DialectConfig = {
    quoteIdentifier: doubleQuoteIdentifier,
    generateStringLiteral: ansiQuoteWithEscapedBackslashesStringLiteral,
    generateModulo: (left, right) =>
        `(toFloat64(${left}) % toFloat64(${right}))`,
    generateLastDay: (arg) => `toLastDayOfMonth(${arg})`,
    generateDateTrunc: (unit, arg, weekStartDay) => {
        if (unit === 'week') {



            if (weekStartDay === 0) {
                return `toStartOfWeek(${arg}, 1)`;
            }
            return `addDays(toStartOfWeek(addDays(${arg}, -${weekStartDay}), 1), ${weekStartDay})`;
        }
        return `${CLICKHOUSE_START_OF[unit]}(${arg})`;
    },
    generateDateAdd: (unit, date, n) =>
        `${CLICKHOUSE_ADD[unit]}(${date}, ${n})`,



    generateDateDiff: (unit, start, end) =>
        `dateDiff('${unit}', ${start}, ${end})`,
    generateLagLead: ({ sqlFunc, args, emitWindow }) => {
        const chFunc = sqlFunc === 'LAG' ? 'lagInFrame' : 'leadInFrame';
        const [value, ...rest] = args;
        const wrapped = [`toNullable(${value})`, ...rest];
        return emitWindow(
            chFunc,
            wrapped,
            'ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING',
        );
    },



    generateSplitPart: (text, delimiter, n) =>
        `splitByString(${delimiter}, ${text})[${n}]`,


    generateStrpos: (text, substring) => `position(${text}, ${substring})`,

    generateStartsWith: (text, prefix) => `startsWith(${text}, ${prefix})`,
};





















const TRINO_CONFIG: DialectConfig = {
    quoteIdentifier: doubleQuoteIdentifier,







    generateStringLiteral: ansiSingleQuoteDoubleStringLiteral,




    generateDivision: (left, right) =>
        `(CAST(${left} AS DOUBLE) / NULLIF(${right}, 0))`,





    generateConcat: (args) =>
        args.length === 1 ? args[0] : `CONCAT(${args.join(', ')})`,
    generateLastDay: (arg) => `LAST_DAY_OF_MONTH(${arg})`,



    generateDateTrunc: (unit, arg, weekStartDay) => {
        if (unit === 'week' && weekStartDay !== 0) {
            return `(DATE_TRUNC('week', (${arg} - INTERVAL '${weekStartDay}' DAY)) + INTERVAL '${weekStartDay}' DAY)`;
        }
        return `DATE_TRUNC('${unit}', ${arg})`;
    },
    generateDateAdd: (unit, date, n) => `DATE_ADD('${unit}', ${n}, ${date})`,
    generateDateDiff: (unit, start, end) =>
        `DATE_DIFF('${unit}', ${start}, ${end})`,


    generateLeft: (text, count) => `SUBSTR(${text}, 1, ${count})`,
    generateRight: (text, count) => `SUBSTR(${text}, -(${count}))`,
};

export const DIALECTS: Record<Dialect, DialectConfig> = {
    postgres: POSTGRES_CONFIG,
    redshift: REDSHIFT_CONFIG,
    bigquery: BIGQUERY_CONFIG,
    snowflake: SNOWFLAKE_CONFIG,
    duckdb: DUCKDB_CONFIG,
    databricks: DATABRICKS_CONFIG,
    clickhouse: CLICKHOUSE_CONFIG,
    athena: TRINO_CONFIG,
    trino: TRINO_CONFIG,
};
