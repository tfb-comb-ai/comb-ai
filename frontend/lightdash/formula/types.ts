// @ts-nocheck
import type {
    ConditionalAggFnName,
    DateFnAstName,
    FunctionName,
    MovingWindowFnName,
    OneOrTwoArgFnName,
    SingleArgFnName,
    ThreeArgFnName,
    TwoArgFnName,
    VariadicFnName,
    WindowFnName,
    ZeroArgFnName,
    ZeroOrOneArgFnName,
} from './functions';

export type Dialect =
    | 'postgres'
    | 'redshift'
    | 'bigquery'
    | 'snowflake'
    | 'duckdb'
    | 'databricks'
    | 'clickhouse'
    | 'athena'
    | 'trino';




export type DateUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';





export type WeekDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface CompileOptions {
    dialect: Dialect;
    columns: Record<string, string>;






    renderAggregate?: (innerSql: string) => string;








    defaultOrderBy?: ReadonlyArray<{
        column: string;
        direction?: 'ASC' | 'DESC';
    }>;




    weekStartDay?: WeekDay;
}



export type ASTNode =
    | BinaryOpNode
    | UnaryOpNode
    | IfNode
    | ConditionalAggregateNode
    | CountIfNode
    | CountDistinctNode
    | WindowedAggregateNode
    | ZeroArgFnNode
    | SingleArgFnNode
    | OneOrTwoArgFnNode
    | TwoArgFnNode
    | ThreeArgFnNode
    | ZeroOrOneArgFnNode
    | VariadicFnNode
    | WindowFnNode
    | MovingWindowFnNode
    | DateFnNode
    | ColumnRefNode
    | NumberLiteralNode
    | StringLiteralNode
    | BooleanLiteralNode
    | ComparisonNode
    | LogicalNode;

export interface BinaryOpNode {
    type: 'BinaryOp';
    op: '+' | '-' | '*' | '/' | '^' | '%';
    left: ASTNode;
    right: ASTNode;
}

export interface UnaryOpNode {
    type: 'UnaryOp';
    op: '-' | 'NOT';
    operand: ASTNode;
}

export interface IfNode {
    type: 'If';
    condition: ASTNode;
    then: ASTNode;
    else: ASTNode | null;
}

export interface ConditionalAggregateNode {
    type: 'ConditionalAggregate';
    name: ConditionalAggFnName;
    value: ASTNode;
    condition: ASTNode;
}

export interface CountIfNode {
    type: 'CountIf';
    condition: ASTNode;
}

export interface CountDistinctNode {
    type: 'CountDistinct';
    arg: ASTNode;
}







export type WindowableAggregateNode =
    | ConditionalAggregateNode
    | CountIfNode
    | CountDistinctNode
    | SingleArgFnNode
    | OneOrTwoArgFnNode
    | ZeroOrOneArgFnNode;

export interface WindowedAggregateNode {
    type: 'WindowedAggregate';
    aggregate: WindowableAggregateNode;
    windowClause: WindowClauseNode;
}

export interface ZeroArgFnNode {
    type: 'ZeroArgFn';
    name: ZeroArgFnName;
}

export interface SingleArgFnNode {
    type: 'SingleArgFn';
    name: SingleArgFnName;
    arg: ASTNode;
}

export interface OneOrTwoArgFnNode {
    type: 'OneOrTwoArgFn';
    name: OneOrTwoArgFnName;
    args: [ASTNode] | [ASTNode, ASTNode];
}

export interface TwoArgFnNode {
    type: 'TwoArgFn';
    name: TwoArgFnName;
    args: [ASTNode, ASTNode];
}

export interface ThreeArgFnNode {
    type: 'ThreeArgFn';
    name: ThreeArgFnName;
    args: [ASTNode, ASTNode, ASTNode];
}

export interface ZeroOrOneArgFnNode {
    type: 'ZeroOrOneArgFn';
    name: ZeroOrOneArgFnName;
    arg: ASTNode | null;
}

export interface VariadicFnNode {
    type: 'VariadicFn';
    name: VariadicFnName;
    args: ASTNode[];
}

export interface WindowFnNode {
    type: 'WindowFn';
    name: WindowFnName;
    args: ASTNode[];
    windowClause: WindowClauseNode | null;
}


export interface MovingWindowFnNode {
    type: 'MovingWindowFn';
    name: MovingWindowFnName;
    arg: ASTNode;
    preceding: number;
    windowClause: WindowClauseNode | null;
}







export interface DateFnNode {
    type: 'DateFn';
    name: DateFnAstName;
    unit: DateUnit;
    args: ASTNode[];
}

export interface ColumnRefNode {
    type: 'ColumnRef';
    name: string;
}

export interface NumberLiteralNode {
    type: 'NumberLiteral';
    value: number;
}

export interface StringLiteralNode {
    type: 'StringLiteral';
    value: string;
}

export interface BooleanLiteralNode {
    type: 'BooleanLiteral';
    value: boolean;
}

export interface ComparisonNode {
    type: 'Comparison';
    op: '=' | '<>' | '>' | '<' | '>=' | '<=';
    left: ASTNode;
    right: ASTNode;
}

export interface LogicalNode {
    type: 'Logical';
    op: 'AND' | 'OR';
    left: ASTNode;
    right: ASTNode;
}

export interface WindowClauseNode {
    type: 'WindowClause';
    orderBy?: { column: ASTNode; direction?: 'ASC' | 'DESC' };
    partitionBy?: ASTNode;
}

export type FunctionCategory =
    | 'math'
    | 'string'
    | 'date'
    | 'logical'
    | 'aggregate'
    | 'window'
    | 'null'
    | 'type';

export interface FunctionDefinition {
    name: FunctionName;
    description: string;
    minArgs: number;
    maxArgs: number;
    category: FunctionCategory;
}
