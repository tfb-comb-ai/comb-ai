// @ts-nocheck
import { FUNCTION_DEFINITIONS } from './functions';
import type { ASTNode } from './types';
import { assertUnreachable } from './utils';

const AGGREGATE_FUNCTION_NAMES: ReadonlySet<string> = new Set(
    FUNCTION_DEFINITIONS.filter((f) => f.category === 'aggregate').map(
        (f) => f.name,
    ),
);








export const isAggregateCall = (node: ASTNode): boolean => {
    switch (node.type) {
        case 'ConditionalAggregate':
        case 'CountIf':
        case 'CountDistinct':
            return true;
        case 'SingleArgFn':
        case 'ZeroOrOneArgFn':
            return AGGREGATE_FUNCTION_NAMES.has(node.name);
        case 'OneOrTwoArgFn':
            return (
                (node.name === 'MIN' || node.name === 'MAX') &&
                node.args.length === 1
            );


        case 'WindowedAggregate':
        case 'BinaryOp':
        case 'UnaryOp':
        case 'If':
        case 'ZeroArgFn':
        case 'TwoArgFn':
        case 'ThreeArgFn':
        case 'VariadicFn':
        case 'WindowFn':
        case 'MovingWindowFn':
        case 'DateFn':
        case 'ColumnRef':
        case 'NumberLiteral':
        case 'StringLiteral':
        case 'BooleanLiteral':
        case 'Comparison':
        case 'Logical':
            return false;
        default:
            return assertUnreachable(node, `Unknown AST node type`);
    }
};





export const containsAggregateOrWindow = (node: ASTNode): boolean => {
    switch (node.type) {
        case 'WindowedAggregate':
        case 'WindowFn':
        case 'MovingWindowFn':
        case 'ConditionalAggregate':
        case 'CountIf':
        case 'CountDistinct':
            return true;
        case 'ColumnRef':
        case 'NumberLiteral':
        case 'StringLiteral':
        case 'BooleanLiteral':
        case 'ZeroArgFn':
            return false;
        case 'BinaryOp':
        case 'Comparison':
        case 'Logical':
            return (
                containsAggregateOrWindow(node.left) ||
                containsAggregateOrWindow(node.right)
            );
        case 'UnaryOp':
            return containsAggregateOrWindow(node.operand);
        case 'If':
            return (
                containsAggregateOrWindow(node.condition) ||
                containsAggregateOrWindow(node.then) ||
                (node.else ? containsAggregateOrWindow(node.else) : false)
            );
        case 'SingleArgFn':
            return isAggregateCall(node) || containsAggregateOrWindow(node.arg);
        case 'ZeroOrOneArgFn':
            return (
                isAggregateCall(node) ||
                (node.arg ? containsAggregateOrWindow(node.arg) : false)
            );
        case 'OneOrTwoArgFn':
            return (
                isAggregateCall(node) ||
                node.args.some((arg) => containsAggregateOrWindow(arg))
            );
        case 'TwoArgFn':
        case 'ThreeArgFn':
        case 'VariadicFn':
        case 'DateFn':
            return node.args.some((arg) => containsAggregateOrWindow(arg));
        default:
            return assertUnreachable(node, `Unknown AST node type`);
    }
};

export const extractColumnRefs = (node: ASTNode): string[] => {
    switch (node.type) {
        case 'ColumnRef':
            return [node.name];
        case 'BinaryOp':
        case 'Comparison':
        case 'Logical':
            return [
                ...extractColumnRefs(node.left),
                ...extractColumnRefs(node.right),
            ];
        case 'UnaryOp':
            return extractColumnRefs(node.operand);
        case 'If':
            return [
                ...extractColumnRefs(node.condition),
                ...extractColumnRefs(node.then),
                ...(node.else ? extractColumnRefs(node.else) : []),
            ];
        case 'ConditionalAggregate':
            return [
                ...extractColumnRefs(node.value),
                ...extractColumnRefs(node.condition),
            ];
        case 'CountIf':
            return extractColumnRefs(node.condition);
        case 'CountDistinct':
            return extractColumnRefs(node.arg);
        case 'WindowedAggregate': {
            const aggRefs = extractColumnRefs(node.aggregate);
            const wc = node.windowClause;
            const partRefs = wc.partitionBy
                ? extractColumnRefs(wc.partitionBy)
                : [];
            const orderRefs = wc.orderBy
                ? extractColumnRefs(wc.orderBy.column)
                : [];
            return [...aggRefs, ...partRefs, ...orderRefs];
        }
        case 'SingleArgFn':
            return extractColumnRefs(node.arg);
        case 'ZeroOrOneArgFn':
            return node.arg ? extractColumnRefs(node.arg) : [];
        case 'OneOrTwoArgFn':
        case 'TwoArgFn':
        case 'ThreeArgFn':
        case 'VariadicFn':
        case 'DateFn':
            return node.args.flatMap(extractColumnRefs);
        case 'WindowFn': {
            const argRefs = node.args.flatMap(extractColumnRefs);
            const wc = node.windowClause;
            const orderRefs = wc?.orderBy
                ? extractColumnRefs(wc.orderBy.column)
                : [];
            const partitionRefs = wc?.partitionBy
                ? extractColumnRefs(wc.partitionBy)
                : [];
            return [...argRefs, ...orderRefs, ...partitionRefs];
        }
        case 'MovingWindowFn': {
            const argRefs = extractColumnRefs(node.arg);
            const wc = node.windowClause;
            const orderRefs = wc?.orderBy
                ? extractColumnRefs(wc.orderBy.column)
                : [];
            const partitionRefs = wc?.partitionBy
                ? extractColumnRefs(wc.partitionBy)
                : [];
            return [...argRefs, ...orderRefs, ...partitionRefs];
        }
        case 'ZeroArgFn':
        case 'NumberLiteral':
        case 'StringLiteral':
        case 'BooleanLiteral':
            return [];
        default:
            return assertUnreachable(node, `Unknown AST node type`);
    }
};
