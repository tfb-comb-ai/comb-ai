// @ts-nocheck
import {
    DATA_APP_VIZ_TEMPLATE,
    type DataAppCreationExperience,
    getErrorMessage,
    type ApiAppVersionSummary,
    type AppClarification,
    type AppChartReference,
    type AppVersionExternalConnectionResource,
    type DataAppClaudeModel,
    type DataAppCodexModel,
    type DataAppVizFieldMapping,
    type AppVizBuildContext,
    type ItemsMap,
} from '@lightdash/common';
import { useCallback, useState } from 'react';
import { v4 as uuid4 } from 'uuid';
import { useAppBuildPoller } from '../../apps/hooks/useAppBuildPoller';
import { useCancelAppVersion } from '../../apps/hooks/useCancelAppVersion';
import { useDeleteApp } from '../../apps/hooks/useDeleteApp';
import { useGenerateApp } from '../../apps/hooks/useGenerateApp';
import { useIterateApp } from '../../apps/hooks/useIterateApp';
import { autoMapDataAppVizFields } from '../utils/autoMapDataAppVizFields';
import { normalizeVizBuildContext } from '../utils/vizBuildContext';

type Args = {
    projectUuid: string | undefined;
    itemsMap: ItemsMap;

    dataAppVizUuid: string | null;

    creationExperience: DataAppCreationExperience;

    chartReference?: AppChartReference;


    onCreated: (
        dataAppVizUuid: string,
        fieldMapping: DataAppVizFieldMapping,
    ) => void;
};


export type VizBuildRequest = {
    description: string;
    fileIds: string[];


    clarifications: AppClarification[];

    externalConnections: AppVersionExternalConnectionResource[];

    includeSampleData?: boolean;


    context?: AppVizBuildContext;




    designUuid?: string | null;
} & (
    | { claudeModel: DataAppClaudeModel; codexModel?: never }
    | { codexModel: DataAppCodexModel; claudeModel?: never }
);


export type DataAppVizDraft = {
    appUuid: string;
    version: number;
    startedAt: Date;
};

type RunningBuild = DataAppVizDraft & { isNew: boolean };

export type DataAppVizBuildState = {

    draftAppUuid: string;





    appUuid: string | null;
    draft: DataAppVizDraft | null;

    startedAt: Date | null;




    claimedVersion: number | null;
    isBuilding: boolean;

    isCancelling: boolean;

    cancelError: string | null;

    pendingPrompt: string | null;

    error: string | null;
    send: (request: VizBuildRequest) => void;

    retry: (() => void) | null;

    interrupt: (() => void) | null;

    cancel: (() => void) | null;

    discard: (() => void) | null;
};












export const useDataAppVizBuild = ({
    projectUuid,
    itemsMap,
    dataAppVizUuid,
    creationExperience,
    chartReference,
    onCreated,
}: Args): DataAppVizBuildState => {

    const [inFlight, setInFlight] = useState<VizBuildRequest | null>(null);
    const [building, setBuilding] = useState<RunningBuild | null>(null);
    const [draftAppUuid, setDraftAppUuid] = useState(() => uuid4());
    const [failed, setFailed] = useState<{
        message: string;
        request: VizBuildRequest | null;
    } | null>(null);
    const [cancelError, setCancelError] = useState<string | null>(null);
    const { mutate: generateApp } = useGenerateApp();
    const { mutate: iterateApp } = useIterateApp();
    const { mutate: cancelVersion, isLoading: isCancelling } =
        useCancelAppVersion();
    const { mutate: deleteApp } = useDeleteApp();

    const handleDone = useCallback(
        (version: ApiAppVersionSummary) => {
            const target = building;
            const request = inFlight;
            setBuilding(null);
            setInFlight(null);
            if (version.status === 'ready') {

                if (target?.isNew && dataAppVizUuid === null) {
                    const fieldMapping = autoMapDataAppVizFields(
                        version.resources?.vizSchema?.fields ?? [],
                        itemsMap,
                    );
                    onCreated(target.appUuid, fieldMapping);
                }
                return;
            }
            setFailed({
                message:
                    version.statusMessage ??
                    version.error ??
                    'That build could not be completed. Please try again.',

                request: target?.isNew ? null : request,
            });
        },
        [building, inFlight, itemsMap, dataAppVizUuid, onCreated],
    );

    useAppBuildPoller(
        projectUuid,
        building?.appUuid,
        building !== null,
        handleDone,
    );

    const send = useCallback(
        (request: VizBuildRequest) => {
            if (!projectUuid || building !== null) return;
            setFailed(null);
            setCancelError(null);
            setInFlight(request);
            const vizContext = normalizeVizBuildContext(
                request.context,
                request.includeSampleData === true,
            );
            const prompt = request.description;
            const files =
                request.fileIds.length > 0 ? request.fileIds : undefined;
            const externalConnections =
                request.externalConnections.length > 0
                    ? request.externalConnections.map(
                          ({ externalConnectionUuid, alias }) => ({
                              externalConnectionUuid,
                              alias,
                          }),
                      )
                    : undefined;
            const charts = chartReference
                ? [
                      {
                          ...chartReference,
                          includeSampleData:
                              request.includeSampleData === true &&
                              !request.context?.sampleRows?.length,
                      },
                  ]
                : undefined;
            const onError = (err: unknown) => {
                setInFlight(null);
                setFailed({ message: getErrorMessage(err), request });
            };

            if (dataAppVizUuid === null) {
                generateApp(
                    {
                        projectUuid,
                        prompt,
                        vizContext,
                        template: DATA_APP_VIZ_TEMPLATE,
                        creationExperience,
                        appUuid: draftAppUuid,
                        fileIds: files,
                        charts,
                        externalConnections,
                        ...(request.designUuid !== undefined
                            ? { designUuid: request.designUuid }
                            : {}),
                        ...(request.codexModel
                            ? { codexModel: request.codexModel }
                            : { claudeModel: request.claudeModel }),
                        clarifications:
                            request.clarifications.length > 0
                                ? request.clarifications
                                : undefined,
                    },
                    {
                        onSuccess: ({ appUuid, version }) => {
                            setDraftAppUuid(uuid4());
                            setBuilding({
                                appUuid,
                                version,
                                startedAt: new Date(),
                                isNew: true,
                            });
                        },
                        onError,
                    },
                );
                return;
            }
            iterateApp(
                {
                    projectUuid,
                    appUuid: dataAppVizUuid,
                    prompt,
                    vizContext,
                    creationExperience,
                    fileIds: files,
                    charts,
                    externalConnections,
                    ...(request.designUuid !== undefined
                        ? { designUuid: request.designUuid }
                        : {}),
                    ...(request.codexModel
                        ? { codexModel: request.codexModel }
                        : { claudeModel: request.claudeModel }),
                },
                {
                    onSuccess: ({ version }) =>
                        setBuilding({
                            appUuid: dataAppVizUuid,
                            version,
                            startedAt: new Date(),
                            isNew: false,
                        }),
                    onError,
                },
            );
        },
        [
            projectUuid,
            dataAppVizUuid,
            creationExperience,
            chartReference,
            building,
            draftAppUuid,
            generateApp,
            iterateApp,
        ],
    );

    const failedRequest = failed?.request ?? null;
    const draft = building?.isNew ? building : null;
    const cancelPreservingApp =
        projectUuid && building
            ? () => {
                  setCancelError(null);
                  cancelVersion(
                      {
                          projectUuid,
                          appUuid: building.appUuid,
                          version: building.version,
                      },
                      {
                          onSuccess: () => {
                              setBuilding(null);
                              setInFlight(null);
                              setFailed(null);
                          },
                          onError: (error) =>
                              setCancelError(getErrorMessage(error)),
                      },
                  );
              }
            : null;

    return {
        draftAppUuid,
        appUuid: building?.appUuid ?? null,
        draft,
        startedAt: building?.startedAt ?? null,
        claimedVersion: building?.version ?? null,



        isBuilding: inFlight !== null,
        isCancelling,
        cancelError,
        pendingPrompt: inFlight?.description ?? null,
        error: failed?.message ?? null,
        send,
        retry: failedRequest ? () => send(failedRequest) : null,
        interrupt: cancelPreservingApp,
        cancel: building && !building.isNew ? cancelPreservingApp : null,
        discard:
            projectUuid && draft
                ? () => {
                      setCancelError(null);

                      cancelVersion(
                          {
                              projectUuid,
                              appUuid: draft.appUuid,
                              version: draft.version,
                          },
                          {
                              onSettled: () =>
                                  deleteApp({
                                      projectUuid,
                                      appUuid: draft.appUuid,
                                  }),
                          },
                      );
                      setBuilding(null);
                      setInFlight(null);
                      setFailed(null);
                  }
                : null,
    };
};
