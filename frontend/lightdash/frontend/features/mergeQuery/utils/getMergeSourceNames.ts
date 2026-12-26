// @ts-nocheck
import { PRIMARY_SOURCE_ID } from '../constants';
import { type MergeEditorSource } from '../context/context';

export type MergeSourceNames = {

    nameByHandle: Record<string, string>;

    handleByName: Record<string, string>;
};







export const getMergeSourceNames = ({
    tableName,
    primarySourceName,
    additionalSources,
}: {
    tableName: string | undefined;

    primarySourceName: string | null;
    additionalSources: MergeEditorSource[];
}): MergeSourceNames => {
    const primary = primarySourceName ?? tableName ?? PRIMARY_SOURCE_ID;
    const taken = new Set([primary]);
    const dedupe = (candidate: string) => {
        let name = candidate;
        let suffix = 2;
        while (taken.has(name)) {
            name = `${candidate}_${suffix}`;
            suffix += 1;
        }
        taken.add(name);
        return name;
    };
    const nameByHandle: Record<string, string> = {
        [PRIMARY_SOURCE_ID]: primary,
    };
    additionalSources.forEach((source) => {
        nameByHandle[source.id] =
            source.name ?? dedupe(source.exploreName ?? source.id);
    });
    return {
        nameByHandle,
        handleByName: Object.fromEntries(
            Object.entries(nameByHandle).map(([handle, name]) => [
                name,
                handle,
            ]),
        ),
    };
};
