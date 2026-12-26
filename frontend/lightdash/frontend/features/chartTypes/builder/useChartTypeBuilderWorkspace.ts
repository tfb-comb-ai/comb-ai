// @ts-nocheck
import {
    DATA_APP_VIZ_TEMPLATE,
    isAppVersionInProgress,
    type AppClarification,
    type AppChartReference,
    type DataAppCreationExperience,
    type DataAppViz,
    type ItemsMap,
} from '@lightdash/common';
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type RefObject,
} from 'react';
import { getAppVersionFailureMessage } from '../../apps/getAppVersionFailureMessage';
import { useAppBuildPoller } from '../../apps/hooks/useAppBuildPoller';
import { type SdkManifest } from '../../apps/hooks/useAppSdkBridge';
import {
    useAppVersionHistory,
    type AppVersionHistory,
} from '../../apps/hooks/useAppVersionHistory';
import {
    useClarificationRound,
    type ClarificationRound,
    type ClarifyParams,
} from '../../apps/hooks/useClarificationRound';
import {
    useDataAppModelSelection,
    type DataAppModelSelection,
} from '../../apps/hooks/useDataAppModelSelection';
import { useElapsedClock } from '../../apps/hooks/useElapsedClock';
import {
    useSdkUpgradeStatus,
    type SdkUpgradeOffer,
} from '../../apps/hooks/useSdkUpgradeStatus';
import {
    getVersionNarration,
    type AppVersionNarrationData,
} from '../../apps/utils/versionNarration';
import { useDataAppVisualization } from '../hooks/useDataAppVisualization';
import {
    useDataAppVizBuild,
    type DataAppVizBuildState,
    type VizBuildRequest,
} from '../hooks/useDataAppVizBuild';
import { type BuilderPromptBarHandle } from './BuilderPromptBar';

const noop = () => undefined;

const toVizClarifyParams = (request: VizBuildRequest): ClarifyParams => ({
    prompt: request.description,
    template: DATA_APP_VIZ_TEMPLATE,
    fileIds: request.fileIds.length > 0 ? request.fileIds : undefined,
});

export type ChartTypeBuilderWorkspaceArgs = {
    projectUuid: string | undefined;



    dataAppVizUuid: string | null;

    creationExperience: DataAppCreationExperience;


    itemsMap: ItemsMap;

    chartReference?: AppChartReference;
};

export type ChartTypeBuilderWorkspaceState = {
    dataAppVizUuid: string | null;
    build: DataAppVizBuildState;
    clarification: ClarificationRound<VizBuildRequest>;
    history: AppVersionHistory;
    modelSelection: DataAppModelSelection;
    isBuilding: boolean;
    buildingPrompt: string | null;
    elapsed: string | null;
    narration: AppVersionNarrationData;
    onCancelBuild: (() => void) | null;
    failureMessage: string | null;
    isClarifyRoundOpen: boolean;

    previewVersion: number | null;

    viewedVersion: number | null;
    onViewVersion: (version: number | null) => void;

    dataAppViz: DataAppViz | undefined;
    isFetchingSchema: boolean;
    hasHistory: boolean;
    isHistoryOpen: boolean;
    openHistory: () => void;
    closeHistory: () => void;
    toggleHistory: () => void;
    isPromptBarMounted: boolean;
    promptSessionKey: string;


    includeSampleData: boolean;
    setIncludeSampleData: (included: boolean) => void;
    composerAppUuid: string;
    sdkUpgradeOffer: SdkUpgradeOffer;
    onSdkManifest: (manifest: SdkManifest) => void;
    promptBarRef: RefObject<BuilderPromptBarHandle | null>;
    onPickExample: ((prompt: string) => void) | null;
};



export const useChartTypeBuilderWorkspace = ({
    projectUuid,
    dataAppVizUuid,
    creationExperience,
    itemsMap,
    chartReference,
}: ChartTypeBuilderWorkspaceArgs): ChartTypeBuilderWorkspaceState => {
    const build = useDataAppVizBuild({
        projectUuid,
        creationExperience,
        chartReference,
        itemsMap,
        dataAppVizUuid,

        onCreated: noop,
    });



    const sendBuild = build.send;
    const onClarifiedBuild = useCallback(
        (request: VizBuildRequest, clarifications: AppClarification[]) =>
            sendBuild({ ...request, clarifications }),
        [sendBuild],
    );



    const clarification = useClarificationRound<VizBuildRequest>({
        projectUuid,
        isFirstBuild: dataAppVizUuid === null,
        toClarifyParams: toVizClarifyParams,
        onBuild: onClarifiedBuild,
    });
    const { reset: resetClarification } = clarification;

    const historyUuid = dataAppVizUuid ?? build.appUuid;
    const history = useAppVersionHistory(projectUuid ?? '', historyUuid);


    const historyLatestInProgress =
        history.latest !== null &&
        isAppVersionInProgress(history.latest.status);
    const buildStartedAt =
        build.startedAt ??
        (historyLatestInProgress && history.latest
            ? new Date(history.latest.createdAt)
            : null);
    const elapsed = useElapsedClock(buildStartedAt);



    const modelSelection = useDataAppModelSelection({
        appUuid: dataAppVizUuid,
        latestVersionModel:
            history.latest?.resources?.codexModel ??
            history.latest?.resources?.claudeModel ??
            null,
    });
    const { clearPick: clearModelPick } = modelSelection;



    const prevVizUuid = useRef(dataAppVizUuid);
    const latestDraftAppUuid = useRef(build.draftAppUuid);
    latestDraftAppUuid.current = build.draftAppUuid;
    const [promptSessionKey, setPromptSessionKey] = useState(
        () => dataAppVizUuid ?? build.draftAppUuid,
    );
    const [pin, setPin] = useState<{
        appUuid: string;
        version: number;


        pinnedAtLatest: number | null;
    } | null>(null);
    const [isHistoryOpen, setIsHistoryOpen] = useState(false);
    const [includeSampleData, setIncludeSampleData] = useState(false);
    useEffect(() => {
        const prev = prevVizUuid.current;
        prevVizUuid.current = dataAppVizUuid;
        if (prev === null && dataAppVizUuid !== null) return;
        setPromptSessionKey(dataAppVizUuid ?? latestDraftAppUuid.current);
        setPin(null);
        setIsHistoryOpen(false);
        setIncludeSampleData(false);
        clearModelPick();
        resetClarification();
    }, [dataAppVizUuid, clearModelPick, resetClarification]);

    const isBuilding = build.isBuilding || historyLatestInProgress;
    const narration = useMemo(
        () =>
            getVersionNarration(
                historyLatestInProgress
                    ? history.latest?.statusHistory
                    : undefined,
            ),
        [history.latest, historyLatestInProgress],
    );



    const externalBuildRunning = !build.isBuilding && historyLatestInProgress;
    useAppBuildPoller(
        projectUuid,
        historyUuid ?? undefined,
        externalBuildRunning,
        noop,
    );



    const viewedVersion = useMemo(() => {
        if (pin === null || pin.appUuid !== dataAppVizUuid) return null;
        if (
            pin.pinnedAtLatest !== null &&
            history.latestReadyVersion !== null &&
            history.latestReadyVersion > pin.pinnedAtLatest
        ) {
            return null;
        }
        const stillReady = history.versions.some(
            (v) => v.version === pin.version && v.status === 'ready',
        );
        return stillReady ? pin.version : null;
    }, [pin, dataAppVizUuid, history.latestReadyVersion, history.versions]);

    const previewVersion = viewedVersion ?? history.latestReadyVersion;
    const { offer: sdkUpgradeOffer, onSdkManifest } = useSdkUpgradeStatus({
        target: 'chart_type',
        bundleKey:
            dataAppVizUuid && history.latestReadyVersion !== null
                ? `${dataAppVizUuid}:${history.latestReadyVersion}`
                : null,
        renderedKey:
            dataAppVizUuid && previewVersion !== null
                ? `${dataAppVizUuid}:${previewVersion}`
                : null,
        isRendering:
            previewVersion !== null &&
            previewVersion === history.latestReadyVersion,
    });



    const { data: dataAppViz, isFetching: isFetchingSchema } =
        useDataAppVisualization(projectUuid, dataAppVizUuid, previewVersion);

    const onViewVersion = useCallback(
        (version: number | null) => {
            if (version === null) {
                setPin(null);
                return;
            }
            if (!dataAppVizUuid) return;
            setPin({
                appUuid: dataAppVizUuid,
                version,
                pinnedAtLatest: history.latestReadyVersion,
            });
        },
        [dataAppVizUuid, history.latestReadyVersion],
    );

    const openHistory = useCallback(() => setIsHistoryOpen(true), []);



    const closeHistory = useCallback(() => {
        setIsHistoryOpen(false);
        setPin(null);
    }, []);
    const toggleHistory = useCallback(
        () => (isHistoryOpen ? closeHistory() : openHistory()),
        [isHistoryOpen, closeHistory, openHistory],
    );

    const promptBarRef = useRef<BuilderPromptBarHandle>(null);
    const onPickExample = useCallback(
        (prompt: string) => promptBarRef.current?.setPrompt(prompt),
        [],
    );


    const buildingPrompt =
        build.pendingPrompt ??
        (historyLatestInProgress ? (history.latest?.prompt ?? null) : null);


    const onCancelBuild = build.isBuilding
        ? build.draft !== null
            ? build.discard
            : build.cancel
        : null;


    const failureMessage =
        history.latestReadyVersion === null &&
        history.latest !== null &&
        !isAppVersionInProgress(history.latest.status) &&
        history.latest.status !== 'ready'
            ? getAppVersionFailureMessage(history.latest)
            : null;

    const hasHistory = dataAppVizUuid !== null && history.versions.length > 0;



    const isPromptBarMounted = !(dataAppVizUuid && history.isLoading);

    return {
        dataAppVizUuid,
        build,
        clarification,
        history,
        modelSelection,
        isBuilding,
        buildingPrompt,
        elapsed,
        narration,
        onCancelBuild,
        failureMessage,
        isClarifyRoundOpen:
            clarification.clarifyingPrompt !== null ||
            clarification.pending !== null,
        previewVersion,
        viewedVersion,
        onViewVersion,
        dataAppViz,
        isFetchingSchema,
        hasHistory,
        isHistoryOpen,
        openHistory,
        closeHistory,
        toggleHistory,
        isPromptBarMounted,
        promptSessionKey,
        includeSampleData,
        setIncludeSampleData,
        composerAppUuid: dataAppVizUuid ?? build.appUuid ?? build.draftAppUuid,
        sdkUpgradeOffer,
        onSdkManifest,
        promptBarRef,
        onPickExample: isPromptBarMounted ? onPickExample : null,
    };
};
