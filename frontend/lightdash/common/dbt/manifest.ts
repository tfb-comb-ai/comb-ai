// @ts-nocheck
import { type AnyType } from '../types/any';
import {
    type DbtManifest,
    type DbtNode,
    type DbtRawModelNode,
} from '../types/dbt';
import { type DbtSemanticMetric } from '../types/dbtSemanticLayer';

export type CombineManifestsResult = {
    manifest: DbtManifest;
    addedModelIds: string[];
};







export type ManifestSource = {
    name: string;
    precedence: number;
    manifest: DbtManifest;
};









export type ManifestCollisionSection =
    | 'nodes'
    | 'metrics'
    | 'sources'
    | 'semantic_models';






export type ManifestCollision = {
    section: ManifestCollisionSection;
    key: string;
    winningSource: string;
    supersededSource: string;
};

export type CombineManifestSourcesResult = {
    manifest: DbtManifest;
    addedModelIds: string[];
    collisions: ManifestCollision[];
};









const mergeSection = <T>(
    orderedSources: ManifestSource[],
    pick: (manifest: DbtManifest) => Record<string, T> | undefined,
    section: ManifestCollisionSection | null,
    collisions: ManifestCollision[],
    annotateValue?: (value: T, sourceName: string) => T,
): Record<string, T> => {
    const merged: Record<string, T> = {};
    const winningSourceByKey: Record<string, string> = {};
    orderedSources.forEach((source) => {
        const entries = pick(source.manifest);
        if (!entries) return;
        Object.entries(entries).forEach(([key, value]) => {
            if (key in merged) {
                if (section !== null) {
                    collisions.push({
                        section,
                        key,
                        winningSource: winningSourceByKey[key],
                        supersededSource: source.name,
                    });
                }
            } else {
                merged[key] = annotateValue
                    ? annotateValue(value, source.name)
                    : value;
                winningSourceByKey[key] = source.name;
            }
        });
    });
    return merged;
};























const mergeManifestSources = (
    sources: ManifestSource[],
    annotateSources: boolean,
): CombineManifestSourcesResult => {
    if (sources.length === 0) {
        throw new Error('combineManifestSources requires at least one source');
    }

    const orderedSources = [...sources].sort(
        (a, b) => a.precedence - b.precedence || a.name.localeCompare(b.name),
    );
    const primary = orderedSources[0];
    const collisions: ManifestCollision[] = [];
    const shouldAnnotateSources = annotateSources && sources.length > 1;

    const mergedNodes = mergeSection<DbtNode>(
        orderedSources,
        (manifest) => manifest.nodes,
        'nodes',
        collisions,
        shouldAnnotateSources
            ? (node, sourceName) =>
                  node.resource_type === 'model'
                      ? { ...node, lightdash_source_name: sourceName }
                      : node
            : undefined,
    );
    const mergedMetrics = mergeSection<DbtSemanticMetric>(
        orderedSources,
        (manifest) => manifest.metrics,
        'metrics',
        collisions,
        shouldAnnotateSources
            ? (metric, sourceName) => ({
                  ...metric,
                  lightdash_source_name: sourceName,
              })
            : undefined,
    );
    const mergedDocs = mergeSection(
        orderedSources,
        (manifest) => manifest.docs,
        null,
        collisions,
    );
    const mergedSources = mergeSection<AnyType>(
        orderedSources,
        (manifest) => manifest.sources,
        'sources',
        collisions,
    );
    const mergedMacros = mergeSection<AnyType>(
        orderedSources,
        (manifest) => manifest.macros,
        null,
        collisions,
    );
    const mergedSemanticModels = mergeSection<AnyType>(
        orderedSources,
        (manifest) => manifest.semantic_models,
        'semantic_models',
        collisions,
    );

    const primaryNodeIds = new Set(Object.keys(primary.manifest.nodes));
    const addedModelIds: string[] = [];
    const seenAddedIds = new Set<string>();
    orderedSources.forEach((source) => {
        if (source === primary) return;
        Object.entries(source.manifest.nodes).forEach(([id, node]) => {
            if (
                !primaryNodeIds.has(id) &&
                !seenAddedIds.has(id) &&
                node.resource_type === 'model' &&
                (node as DbtRawModelNode).compiled === true
            ) {
                addedModelIds.push(id);
                seenAddedIds.add(id);
            }
        });
    });






    const manifest: DbtManifest = {
        ...primary.manifest,
        nodes: mergedNodes,
        metrics: mergedMetrics,
        docs: mergedDocs,
    };
    if (
        orderedSources.some((source) => source.manifest.sources !== undefined)
    ) {
        manifest.sources = mergedSources;
    }
    if (orderedSources.some((source) => source.manifest.macros !== undefined)) {
        manifest.macros = mergedMacros;
    }
    if (
        orderedSources.some(
            (source) => source.manifest.semantic_models !== undefined,
        )
    ) {
        manifest.semantic_models = mergedSemanticModels;
    }

    return { manifest, addedModelIds, collisions };
};

export const combineManifestSources = (
    sources: ManifestSource[],
): CombineManifestSourcesResult => mergeManifestSources(sources, true);












export const combineManifests = (
    primary: DbtManifest,
    external: DbtManifest,
): CombineManifestsResult => {
    const { manifest, addedModelIds } = mergeManifestSources(
        [
            { name: 'primary', precedence: 0, manifest: primary },
            { name: 'external', precedence: 1, manifest: external },
        ],
        false,
    );
    return { manifest, addedModelIds };
};
