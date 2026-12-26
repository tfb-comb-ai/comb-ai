// @ts-nocheck




import { LightdashParameters } from '../compiler/parameters';







function stripParameterPrefix(paramName: string): string {
    const shortPrefix = `${LightdashParameters.PREFIX_SHORT}.`;
    const longPrefix = `${LightdashParameters.PREFIX}.`;

    if (paramName.startsWith(shortPrefix)) {
        return paramName.substring(shortPrefix.length);
    }
    if (paramName.startsWith(longPrefix)) {
        return paramName.substring(longPrefix.length);
    }
    return paramName;
}




function removeQuotes(value: string): string {
    if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
    ) {
        const unquoted = value.slice(1, -1);

        return unquoted.replace(/\\"/g, '"').replace(/\\'/g, "'");
    }
    return value;
}




function getConditionValue(
    value: string,
    parameters: Record<string, unknown>,
): unknown {

    if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
    ) {
        return value.slice(1, -1);
    }


    const paramName = stripParameterPrefix(value);
    return parameters[paramName];
}




function evaluateCondition(
    condition: string,
    parameters: Record<string, unknown>,
): boolean {

    if (condition.includes('!=')) {
        const [left, right] = condition
            .split('!=')
            .map((s: string) => s.trim());
        const leftValue = getConditionValue(left, parameters);
        const rightValue = getConditionValue(right, parameters);
        return leftValue !== rightValue;
    }


    if (condition.includes('==')) {
        const [left, right] = condition
            .split('==')
            .map((s: string) => s.trim());
        const leftValue = getConditionValue(left, parameters);
        const rightValue = getConditionValue(right, parameters);
        return leftValue === rightValue;
    }


    const value = getConditionValue(condition, parameters);
    return Boolean(value);
}





function findIndexOutsideQuotes(str: string, searchChar: string): number {
    let inDoubleQuote = false;
    let inSingleQuote = false;
    let i = 0;

    while (i < str.length) {
        const char = str[i];


        if (char === '\\' && (inDoubleQuote || inSingleQuote)) {
            i += 2;
        } else {

            if (char === '"' && !inSingleQuote) {
                inDoubleQuote = !inDoubleQuote;
            } else if (char === "'" && !inDoubleQuote) {
                inSingleQuote = !inSingleQuote;
            }


            if (!inDoubleQuote && !inSingleQuote && char === searchChar) {
                return i;
            }

            i += 1;
        }
    }

    return -1;
}






function evaluateTernaryExpression(
    expression: string,
    parameters: Record<string, unknown>,
): string {

    const questionIndex = findIndexOutsideQuotes(expression, '?');
    if (questionIndex === -1) {
        return expression;
    }

    const conditionPart = expression.substring(0, questionIndex).trim();
    const valuesPart = expression.substring(questionIndex + 1);


    const colonIndex = findIndexOutsideQuotes(valuesPart, ':');
    if (colonIndex === -1) {
        return expression;
    }

    const trueValue = valuesPart.substring(0, colonIndex).trim();
    const falseValue = valuesPart.substring(colonIndex + 1).trim();


    const conditionResult = evaluateCondition(conditionPart, parameters);


    const result = conditionResult ? trueValue : falseValue;
    return removeQuotes(result);
}








export function evaluateConditionalFormatExpression(
    formatString: string,
    parameters: Record<string, unknown> = {},
): string {

    const placeholderRegex = /\$\{([^}]+)\}/g;

    const result = formatString.replace(
        placeholderRegex,
        (match: string, expression: string) => {
            const trimmedExpr = expression.trim();


            if (
                findIndexOutsideQuotes(trimmedExpr, '?') !== -1 &&
                findIndexOutsideQuotes(trimmedExpr, ':') !== -1
            ) {
                return evaluateTernaryExpression(trimmedExpr, parameters);
            }


            const paramName = stripParameterPrefix(trimmedExpr);
            const value = parameters[paramName];
            return value !== undefined ? String(value) : match;
        },
    );

    return result;
}
