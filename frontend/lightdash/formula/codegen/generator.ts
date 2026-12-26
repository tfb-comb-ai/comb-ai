// @ts-nocheck
import { isAggregateCall } from '../ast';
import type {
    ASTNode,
    BinaryOpNode,
    BooleanLiteralNode,
    ColumnRefNode,
    ComparisonNode,
    CompileOptions,
    ConditionalAggregateNode,
    CountDistinctNode,
    CountIfNode,
    DateFnNode,
    DateUnit,
    IfNode,
    LogicalNode,
    MovingWindowFnNode,
    NumberLiteralNode,
    OneOrTwoArgFnNode,
    SingleArgFnNode,
    StringLiteralNode,
    ThreeArgFnNode,
    TwoArgFnNode,
    UnaryOpNode,
    VariadicFnNode,
    WeekDay,
    WindowClauseNode,
    WindowedAggregateNode,
    WindowFnNode,
    ZeroArgFnNode,
    ZeroOrOneArgFnNode,
} from '../types';
import { assertUnreachable } from '../utils';
import type { DialectConfig } from './dialects';




export class SqlGenerator {
    constructor(
        protected options: CompileOptions,
        protected dialect: DialectConfig,
    ) {}








    generate(node: ASTNode): string {
        const sql = this.generateNode(node);
        if (isAggregateCall(node) && this.options.renderAggregate) {
            return this.options.renderAggregate(sql);
        }
        return sql;
    }

    protected generateNode(node: ASTNode): string {
        switch (node.type) {
            case 'BinaryOp':
                return this.generateBinaryOp(node);
            case 'UnaryOp':
                return this.generateUnaryOp(node);
            case 'If':
                return this.generateIf(node);
            case 'ConditionalAggregate':
                return this.generateConditionalAggregate(node);
            case 'CountIf':
                return this.generateCountIf(node);
            case 'CountDistinct':
                return this.generateCountDistinct(node);
            case 'WindowedAggregate':
                return this.generateWindowedAggregate(node);
            case 'ZeroArgFn':
                return this.generateZeroArgFn(node);
            case 'SingleArgFn':
                return this.generateSingleArgFn(node);
            case 'OneOrTwoArgFn':
                return this.generateOneOrTwoArgFn(node);
            case 'TwoArgFn':
                return this.generateTwoArgFn(node);
            case 'ThreeArgFn':
                return this.generateThreeArgFn(node);
            case 'ZeroOrOneArgFn':
                return this.generateZeroOrOneArgFn(node);
            case 'VariadicFn':
                return this.generateVariadicFn(node);
            case 'WindowFn':
                return this.generateWindowFn(node);
            case 'MovingWindowFn':
                return this.generateMovingWindowFn(node);
            case 'DateFn':
                return this.generateDateFn(node);
            case 'ColumnRef':
                return this.generateColumnRef(node);
            case 'NumberLiteral':
                return this.generateNumberLiteral(node);
            case 'StringLiteral':
                return this.generateStringLiteral(node);
            case 'BooleanLiteral':
                return this.generateBooleanLiteral(node);
            case 'Comparison':
                return this.generateComparison(node);
            case 'Logical':
                return this.generateLogical(node);
            default:
                return assertUnreachable(
                    node,
                    `Unknown node type: ${(node as Record<string, unknown>).type}`,
                );
        }
    }

    protected generateBinaryOp(node: BinaryOpNode): string {
        const left = this.generate(node.left);
        const right = this.generate(node.right);

        switch (node.op) {
            case '+':
            case '-':
            case '*':
                return `(${left} ${node.op} ${right})`;
            case '/':
                return this.generateDivision(left, right);
            case '^':
                return `POWER(${left}, ${right})`;
            case '%':
                return this.generateModulo(left, right);
            default:
                return assertUnreachable(
                    node.op,
                    `Unknown operator: ${node.op}`,
                );
        }
    }

    protected generateUnaryOp(node: UnaryOpNode): string {
        const operand = this.generate(node.operand);
        switch (node.op) {
            case '-':
                return `(-(${operand}))`;
            case 'NOT':
                return `(NOT ${operand})`;
            default:
                return assertUnreachable(
                    node.op,
                    `Unknown unary op: ${node.op}`,
                );
        }
    }

    protected generateIf(node: IfNode): string {
        const condition = this.generate(node.condition);
        const then = this.generate(node.then);
        const else_ = node.else ? this.generate(node.else) : 'NULL';
        return `CASE WHEN ${condition} THEN ${then} ELSE ${else_} END`;
    }

    protected generateConditionalAggregate(
        node: ConditionalAggregateNode,
    ): string {
        const value = this.generate(node.value);
        const condition = this.generate(node.condition);
        switch (node.name) {
            case 'SUMIF':
                return `SUM(CASE WHEN ${condition} THEN ${value} END)`;
            case 'AVERAGEIF':
                return `AVG(CASE WHEN ${condition} THEN ${value} END)`;
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown conditional aggregate: ${node.name}`,
                );
        }
    }

    protected generateCountIf(node: CountIfNode): string {
        const condition = this.generate(node.condition);
        return `COUNT(CASE WHEN ${condition} THEN 1 END)`;
    }

    protected generateCountDistinct(node: CountDistinctNode): string {
        return `COUNT(DISTINCT ${this.generate(node.arg)})`;
    }






    protected generateWindowedAggregate(node: WindowedAggregateNode): string {
        const inner = this.generateNode(node.aggregate);
        return `${inner} ${this.formatOverClause(node.windowClause)}`;
    }

    protected formatOverClause(wc: WindowClauseNode): string {
        const parts: string[] = [];
        if (wc.partitionBy) {
            parts.push(`PARTITION BY ${this.generate(wc.partitionBy)}`);
        }
        if (wc.orderBy) {
            const dir = wc.orderBy.direction ? ` ${wc.orderBy.direction}` : '';
            parts.push(`ORDER BY ${this.generate(wc.orderBy.column)}${dir}`);
        }
        return parts.length === 0 ? 'OVER ()' : `OVER (${parts.join(' ')})`;
    }

    protected generateZeroArgFn(node: ZeroArgFnNode): string {
        switch (node.name) {
            case 'TODAY':
                return this.generateToday();
            case 'NOW':
                return this.generateNow();
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown zero-arg function: ${node.name}`,
                );
        }
    }

    protected generateSingleArgFn(node: SingleArgFnNode): string {
        const arg = this.generate(node.arg);
        switch (node.name) {
            case 'ABS':
                return `ABS(${arg})`;
            case 'CEIL':
            case 'CEILING':
                return `CEIL(${arg})`;
            case 'FLOOR':
                return `FLOOR(${arg})`;
            case 'LEN':
            case 'LENGTH':
                return this.generateLength(arg);
            case 'TRIM':
                return `TRIM(${arg})`;
            case 'LOWER':
                return `LOWER(${arg})`;
            case 'UPPER':
                return `UPPER(${arg})`;
            case 'YEAR':
                return this.generateExtract('YEAR', arg);
            case 'MONTH':
                return this.generateExtract('MONTH', arg);
            case 'DAY':
                return this.generateExtract('DAY', arg);
            case 'LAST_DAY':
                return this.generateLastDay(arg);
            case 'ISNULL':
                return `(${arg} IS NULL)`;
            case 'SUM':
                return `SUM(${arg})`;
            case 'AVERAGE':
            case 'AVG':
                return this.generateAvg(arg);
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown single-arg function: ${node.name}`,
                );
        }
    }

    protected generateOneOrTwoArgFn(node: OneOrTwoArgFnNode): string {
        const args = node.args.map((a) => this.generate(a));
        switch (node.name) {
            case 'ROUND':
                if (this.dialect.generateRound) {
                    return this.dialect.generateRound(args[0], args[1]);
                }
                return `ROUND(${args[0]}${args[1] !== undefined ? `, ${args[1]}` : ''})`;
            case 'MIN':
                return args.length === 1
                    ? `MIN(${args[0]})`
                    : `LEAST(${args.join(', ')})`;
            case 'MAX':
                return args.length === 1
                    ? `MAX(${args[0]})`
                    : `GREATEST(${args.join(', ')})`;
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown one-or-two-arg function: ${node.name}`,
                );
        }
    }

    protected generateTwoArgFn(node: TwoArgFnNode): string {
        const [a, b] = node.args.map((x) => this.generate(x));
        switch (node.name) {
            case 'LEFT':
                return this.generateLeft(a, b);
            case 'RIGHT':
                return this.generateRight(a, b);
            case 'STRPOS':
                return this.generateStrpos(a, b);
            case 'STARTS_WITH':
                return this.generateStartsWith(a, b);
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown two-arg function: ${node.name}`,
                );
        }
    }

    protected generateLeft(text: string, count: string): string {
        return (
            this.dialect.generateLeft?.(text, count) ??
            `LEFT(${text}, ${count})`
        );
    }

    protected generateRight(text: string, count: string): string {
        return (
            this.dialect.generateRight?.(text, count) ??
            `RIGHT(${text}, ${count})`
        );
    }

    protected generateStrpos(text: string, substring: string): string {
        return (
            this.dialect.generateStrpos?.(text, substring) ??
            `STRPOS(${text}, ${substring})`
        );
    }

    protected generateStartsWith(text: string, prefix: string): string {
        return (
            this.dialect.generateStartsWith?.(text, prefix) ??
            `STARTS_WITH(${text}, ${prefix})`
        );
    }

    protected generateThreeArgFn(node: ThreeArgFnNode): string {
        const [a, b, c] = node.args.map((x) => this.generate(x));
        switch (node.name) {
            case 'REPLACE':
                return `REPLACE(${a}, ${b}, ${c})`;
            case 'SUBSTRING':
                return this.generateSubstring(a, b, c);
            case 'SPLIT_PART':
                return this.generateSplitPart(a, b, c);
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown three-arg function: ${node.name}`,
                );
        }
    }

    protected generateSplitPart(
        text: string,
        delimiter: string,
        n: string,
    ): string {
        return (
            this.dialect.generateSplitPart?.(text, delimiter, n) ??
            `SPLIT_PART(${text}, ${delimiter}, ${n})`
        );
    }

    protected generateSubstring(
        text: string,
        start: string,
        length: string,
    ): string {
        return (
            this.dialect.generateSubstring?.(text, start, length) ??
            `SUBSTRING(${text}, ${start}, ${length})`
        );
    }

    protected generateZeroOrOneArgFn(node: ZeroOrOneArgFnNode): string {
        switch (node.name) {
            case 'COUNT':
                return node.arg
                    ? `COUNT(${this.generate(node.arg)})`
                    : 'COUNT(*)';
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown zero-or-one-arg function: ${node.name}`,
                );
        }
    }

    protected generateVariadicFn(node: VariadicFnNode): string {
        const args = node.args.map((a) => this.generate(a));
        switch (node.name) {
            case 'CONCAT':
                return this.generateConcat(args);
            case 'COALESCE':
                return `COALESCE(${args.join(', ')})`;
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown variadic function: ${node.name}`,
                );
        }
    }

    protected generateWindowFn(node: WindowFnNode): string {
        const args = node.args.map((a) => this.generate(a));
        switch (node.name) {
            case 'ROW_NUMBER':
                return this.generateWindowFunction('ROW_NUMBER', [], node);
            case 'RANK':
                return this.generateWindowFunction('RANK', [], node);
            case 'DENSE_RANK':
                return this.generateWindowFunction('DENSE_RANK', [], node);
            case 'RUNNING_TOTAL':
                return this.generateWindowFunction(
                    'SUM',
                    [args[0]],
                    node,
                    'ROWS UNBOUNDED PRECEDING',
                );
            case 'NTILE':
                return this.generateWindowFunction('NTILE', [args[0]], node);








            case 'FIRST':
            case 'LAST': {
                const sqlFn =
                    node.name === 'FIRST' ? 'FIRST_VALUE' : 'LAST_VALUE';
                return this.generateWindowFunction(
                    sqlFn,
                    [args[0]],
                    node,
                    'ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING',
                );
            }
            case 'LAG':
            case 'LEAD':
                return this.dispatchLagLead(node.name, args, node);
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown window function: ${node.name}`,
                );
        }
    }

    protected generateMovingWindowFn(node: MovingWindowFnNode): string {
        const arg = this.generate(node.arg);
        const frame = `ROWS BETWEEN ${node.preceding} PRECEDING AND CURRENT ROW`;
        switch (node.name) {
            case 'MOVING_SUM':
                return this.generateWindowFunction('SUM', [arg], node, frame);
            case 'MOVING_AVG':

                return this.appendOverClause(
                    this.generateAvg(arg),
                    node,
                    frame,
                );
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown moving-window function: ${node.name}`,
                );
        }
    }

    protected generateColumnRef(node: ColumnRefNode): string {
        const column = this.options.columns[node.name];
        if (!column) {
            throw new Error(
                `Unknown column reference: ${node.name}. Available columns: ${Object.keys(this.options.columns).join(', ')}`,
            );
        }
        return this.quoteIdentifier(column);
    }

    protected generateNumberLiteral(node: NumberLiteralNode): string {
        return String(node.value);
    }

    protected generateBooleanLiteral(node: BooleanLiteralNode): string {
        return node.value ? 'TRUE' : 'FALSE';
    }

    protected generateComparison(node: ComparisonNode): string {
        const left = this.generate(node.left);
        const right = this.generate(node.right);
        return `(${left} ${node.op} ${right})`;
    }

    protected generateLogical(node: LogicalNode): string {
        const left = this.generate(node.left);
        const right = this.generate(node.right);
        return `(${left} ${node.op} ${right})`;
    }





    protected quoteIdentifier(name: string): string {
        return this.dialect.quoteIdentifier(name);
    }

    protected generateStringLiteral(node: StringLiteralNode): string {
        if (this.dialect.generateStringLiteral) {
            return this.dialect.generateStringLiteral(node);
        }
        const escaped = node.value.replace(/'/g, "''");
        return `'${escaped}'`;
    }

    protected generateModulo(left: string, right: string): string {
        return (
            this.dialect.generateModulo?.(left, right) ??
            `MOD(${left}, ${right})`
        );
    }

    protected generateDivision(left: string, right: string): string {
        return (
            this.dialect.generateDivision?.(left, right) ??
            `(${left} / NULLIF(${right}, 0))`
        );
    }






    protected dispatchLagLead(
        sqlFunc: 'LAG' | 'LEAD',
        args: string[],
        node: { windowClause?: WindowClauseNode | null },
    ): string {
        const emitWindow = (
            fn: string,
            funcArgs: string[],
            frameClause?: string,
        ) => this.generateWindowFunction(fn, funcArgs, node, frameClause);

        if (this.dialect.generateLagLead) {
            return this.dialect.generateLagLead({
                sqlFunc,
                args,
                emitWindow,
            });
        }
        return emitWindow(sqlFunc, args);
    }




    protected generateConcat(args: string[]): string {
        if (this.dialect.generateConcat) {
            return this.dialect.generateConcat(args);
        }
        return `CONCAT(${args.join(', ')})`;
    }

    protected generateAvg(arg: string): string {
        if (this.dialect.generateAvg) {
            return this.dialect.generateAvg(arg);
        }
        return `AVG(${arg})`;
    }

    protected generateLength(expr: string): string {
        return `LENGTH(${expr})`;
    }

    protected generateToday(): string {
        return 'CURRENT_DATE';
    }

    protected generateNow(): string {
        return 'CURRENT_TIMESTAMP';
    }

    protected generateExtract(part: string, expr: string): string {
        return `EXTRACT(${part} FROM ${expr})`;
    }

    protected generateLastDay(arg: string): string {
        return this.dialect.generateLastDay?.(arg) ?? `LAST_DAY(${arg})`;
    }

    protected generateDateFn(node: DateFnNode): string {
        switch (node.name) {
            case 'DATE_TRUNC':
                return this.generateDateTrunc(
                    node.unit,
                    this.generate(node.args[0]),
                );
            case 'DATE_ADD':
                return this.generateDateAdd(
                    node.unit,
                    this.generate(node.args[0]),
                    this.generate(node.args[1]),
                );
            case 'DATE_DIFF':
                return this.generateDateDiff(
                    node.unit,
                    this.generate(node.args[0]),
                    this.generate(node.args[1]),
                );
            default:
                return assertUnreachable(
                    node.name,
                    `Unknown date function: ${node.name}`,
                );
        }
    }

    protected generateDateTrunc(unit: DateUnit, arg: string): string {
        const weekStartDay = this.options.weekStartDay ?? 0;
        return (
            this.dialect.generateDateTrunc?.(unit, arg, weekStartDay) ??
            this.defaultDateTrunc(unit, arg, weekStartDay)
        );
    }






    protected defaultDateTrunc(
        unit: DateUnit,
        arg: string,
        weekStartDay: WeekDay,
    ): string {
        if (unit === 'week' && weekStartDay !== 0) {
            const diff = `${weekStartDay} days`;
            return `(DATE_TRUNC('week', (${arg} - INTERVAL '${diff}')) + INTERVAL '${diff}')`;
        }
        return `DATE_TRUNC('${unit}', ${arg})`;
    }

    protected generateDateAdd(unit: DateUnit, date: string, n: string): string {
        return (
            this.dialect.generateDateAdd?.(unit, date, n) ??
            this.defaultDateAdd(unit, date, n)
        );
    }






    protected defaultDateAdd(unit: DateUnit, date: string, n: string): string {
        if (unit === 'quarter') {
            return `(${date} + (${n}) * INTERVAL '3 months')`;
        }
        return `(${date} + (${n}) * INTERVAL '1 ${unit}')`;
    }

    protected generateDateDiff(
        unit: DateUnit,
        start: string,
        end: string,
    ): string {
        const weekStartDay = this.options.weekStartDay ?? 0;





        if (unit === 'week' && weekStartDay !== 0) {
            const startTrunc = this.generateDateTrunc('week', start);
            const endTrunc = this.generateDateTrunc('week', end);
            return `(${this.invokeDateDiff('day', startTrunc, endTrunc)} / 7)`;
        }

        return this.invokeDateDiff(unit, start, end);
    }

    private invokeDateDiff(unit: DateUnit, start: string, end: string): string {
        return (
            this.dialect.generateDateDiff?.(unit, start, end) ??
            this.defaultDateDiff(unit, start, end)
        );
    }









    protected defaultDateDiff(
        unit: DateUnit,
        start: string,
        end: string,
    ): string {
        switch (unit) {
            case 'day':
                return `((${end})::date - (${start})::date)`;
            case 'week':
                return `((DATE_TRUNC('week', ${end})::date - DATE_TRUNC('week', ${start})::date) / 7)`;
            case 'month':
                return `((DATE_PART('year', ${end}) - DATE_PART('year', ${start})) * 12 + (DATE_PART('month', ${end}) - DATE_PART('month', ${start})))::int`;
            case 'quarter':
                return `((DATE_PART('year', ${end}) - DATE_PART('year', ${start})) * 4 + (DATE_PART('quarter', ${end}) - DATE_PART('quarter', ${start})))::int`;
            case 'year':
                return `(DATE_PART('year', ${end}) - DATE_PART('year', ${start}))::int`;
            default:
                return assertUnreachable(
                    unit,
                    `Unknown DATE_DIFF unit: ${unit}`,
                );
        }
    }













    protected appendOverClause(
        funcCall: string,
        node: { windowClause?: WindowClauseNode | null },
        frameClause?: string,
    ): string {
        const overParts: string[] = [];

        const wc = node.windowClause;
        if (wc?.partitionBy) {
            overParts.push(`PARTITION BY ${this.generate(wc.partitionBy)}`);
        }
        if (wc?.orderBy) {
            const dir = wc.orderBy.direction ? ` ${wc.orderBy.direction}` : '';
            overParts.push(
                `ORDER BY ${this.generate(wc.orderBy.column)}${dir}`,
            );
        } else {
            const defaultOrder = this.options.defaultOrderBy;
            if (defaultOrder && defaultOrder.length > 0) {
                const cols = defaultOrder
                    .map((entry) => {
                        const dir = entry.direction
                            ? ` ${entry.direction}`
                            : '';
                        return `${this.quoteIdentifier(entry.column)}${dir}`;
                    })
                    .join(', ');
                overParts.push(`ORDER BY ${cols}`);
            }
        }

        const framePart = frameClause ? ` ${frameClause}` : '';
        return `${funcCall} OVER (${overParts.join(' ')}${framePart})`;
    }

    protected generateWindowFunction(
        sqlFunc: string,
        funcArgs: string[],
        node: { windowClause?: WindowClauseNode | null },
        frameClause?: string,
    ): string {
        const funcCall =
            funcArgs.length > 0
                ? `${sqlFunc}(${funcArgs.join(', ')})`
                : `${sqlFunc}()`;
        return this.appendOverClause(funcCall, node, frameClause);
    }
}
