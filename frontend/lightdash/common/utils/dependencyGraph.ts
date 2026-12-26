// @ts-nocheck



export interface DependencyNode {
    name: string;
    dependencies: string[];
}




















export function detectCircularDependencies(
    dependencies: DependencyNode[],
    errorPrefix: string = 'items',
): void {
    const visited = new Set<string>();
    const recursionStack = new Set<string>();

    const dfs = (nodeName: string, path: string[]): void => {
        if (recursionStack.has(nodeName)) {
            const cycle = [...path, nodeName].join(' -> ');
            throw new Error(
                `Circular dependency detected in ${errorPrefix}: ${cycle}`,
            );
        }

        if (visited.has(nodeName)) {
            return;
        }

        visited.add(nodeName);
        recursionStack.add(nodeName);

        const node = dependencies.find((d) => d.name === nodeName);
        if (node) {
            for (const dep of node.dependencies) {

                if (dependencies.some((d) => d.name === dep)) {
                    dfs(dep, [...path, nodeName]);
                }
            }
        }

        recursionStack.delete(nodeName);
    };


    for (const dep of dependencies) {
        if (!visited.has(dep.name)) {
            dfs(dep.name, []);
        }
    }
}
