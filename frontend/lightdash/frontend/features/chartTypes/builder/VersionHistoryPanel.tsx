// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    diffDataAppVizSchema,
    hasDataAppVizSchemaChanges,
    summarizeDataAppVizSchemaChanges,
    type ApiAppVersionSummary,
    type DataAppVizSchema,
    type DataAppVizSchemaChanges,
} from '@lightdash/common';
import { useState, type FC } from 'react';
import AppVersionHistoryPanel from '../../apps/components/AppVersionHistoryPanel';
import VersionHistoryDisclosure from '../../apps/components/VersionHistoryDisclosure';
import VizSchemaChangesList from '../components/VizSchemaChangesList';
import { type DataAppVizBuildState } from '../hooks/useDataAppVizBuild';
import RestoreVersionModal from './RestoreVersionModal';

type Props = {
    projectUuid: string;
    appUuid: string;

    versions: ApiAppVersionSummary[];
    latestReadyVersion: number | null;

    viewedVersion: number | null;
    onView: (version: number | null) => void;
    onClose: () => void;
    build: DataAppVizBuildState;
    hasEarlier: boolean;
    isFetchingEarlier: boolean;
    fetchEarlier: () => void;
    currentThreadNumber: number | null;
};

const VersionChanges: FC<{
    version: number;
    changes: DataAppVizSchemaChanges;
}> = ({ version, changes }) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <VersionHistoryDisclosure
        label={shuziBiTranslate("lightdash:ui_what_changed_8da27fd4")}
        ariaLabel={`What changed in v${version}`}
        summary={summarizeDataAppVizSchemaChanges(changes).join(' · ')}
    >
        <VizSchemaChangesList changes={changes} compact />
    </VersionHistoryDisclosure>
); };

const schemaOf = (version: ApiAppVersionSummary): DataAppVizSchema | null =>
    version.status === 'ready' ? (version.resources?.vizSchema ?? null) : null;






const getVersionSchemaChanges = (
    newestFirst: ApiAppVersionSummary[],
): Map<number, DataAppVizSchemaChanges> => {
    const changes = new Map<number, DataAppVizSchemaChanges>();
    newestFirst.forEach((version, index) => {
        const schema = schemaOf(version);
        if (!schema) return;
        const previous = newestFirst
            .slice(index + 1)
            .map(schemaOf)
            .find((candidate) => candidate !== null);
        if (!previous) return;
        const diff = diffDataAppVizSchema(previous, schema);
        if (hasDataAppVizSchemaChanges(diff))
            changes.set(version.version, diff);
    });
    return changes;
};





const VersionHistoryPanel: FC<Props> = ({
    projectUuid,
    appUuid,
    versions,
    latestReadyVersion,
    viewedVersion,
    onView,
    onClose,
    build,
    hasEarlier,
    isFetchingEarlier,
    fetchEarlier,
    currentThreadNumber,
}) => {
    const [restoreTarget, setRestoreTarget] = useState<number | null>(null);

    const ordered = [...versions].sort((a, b) => b.version - a.version);
    const schemaChanges = getVersionSchemaChanges(ordered);


    const isClaimedInHistory =
        build.claimedVersion !== null &&
        versions.some((v) => v.version === build.claimedVersion);
    const liveBuild =
        build.isBuilding && !isClaimedInHistory
            ? {
                  claimedVersion: build.claimedVersion,
                  pendingPrompt: build.pendingPrompt,
              }
            : null;

    return (
        <>
            <AppVersionHistoryPanel
                versions={versions}
                latestReadyVersion={latestReadyVersion}
                viewedVersion={viewedVersion}
                onView={onView}
                onRestore={setRestoreTarget}
                onClose={onClose}
                onBack={null}
                liveBuild={liveBuild}
                hasEarlier={hasEarlier}
                isFetchingEarlier={isFetchingEarlier}
                fetchEarlier={fetchEarlier}
                currentThreadNumber={currentThreadNumber}
                emptyPromptLabel="Uploaded from source"
                olderVersionTime="absolute"
                renderEntryExtras={(version) => {
                    const changes = schemaChanges.get(version.version);
                    return changes ? (
                        <VersionChanges
                            version={version.version}
                            changes={changes}
                        />
                    ) : null;
                }}
            />
            {restoreTarget !== null && (
                <RestoreVersionModal
                    projectUuid={projectUuid}
                    appUuid={appUuid}
                    version={restoreTarget}
                    onClose={() => setRestoreTarget(null)}
                />
            )}
        </>
    );
};

export default VersionHistoryPanel;
