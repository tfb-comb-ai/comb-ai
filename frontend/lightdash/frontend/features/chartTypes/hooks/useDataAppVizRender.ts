// @ts-nocheck
import {
    type ApiDataAppVizPreviewTokenResponse,
    type ApiDataAppVizRenderMetadataResponse,
    type ApiError,
    type DataAppVizRenderMetadata,
} from '@lightdash/common';
import { useQuery, useQueryClient } from '@tanstack/react-query-v4';
import { lightdashApi } from '../../../api';
import {
    getPreviewTokenRefetchInterval,
    previewTokenQueryOptions,
} from '../../apps/hooks/previewTokenQueryOptions';

const DATA_APP_VIZ_RENDER_POLL_INTERVAL_MS = 3000;
const DATA_APP_VIZ_RENDER_MAX_RETRIES = 3;

type DataAppVizRenderTarget = {
    isEmbedded: boolean;
    savedChartUuid: string | undefined;


    chartVersionUuid?: string | undefined;
};



const getRenderBaseUrl = (
    projectUuid: string,
    dataAppVizUuid: string,
    { isEmbedded, savedChartUuid }: DataAppVizRenderTarget,
): string => {
    if (isEmbedded) {
        return `/embed/${projectUuid}/chart/${savedChartUuid}/visualizations/${dataAppVizUuid}`;
    }
    return savedChartUuid
        ? `/ee/projects/${projectUuid}/apps/visualizations/${dataAppVizUuid}/charts/${savedChartUuid}`
        : `/ee/projects/${projectUuid}/apps/visualizations/${dataAppVizUuid}`;
};

const getChartVersionQuery = ({
    isEmbedded,
    savedChartUuid,
    chartVersionUuid,
}: DataAppVizRenderTarget): string =>
    !isEmbedded && savedChartUuid && chartVersionUuid
        ? `?chartVersionUuid=${chartVersionUuid}`
        : '';


const getRenderMetadataQuery = (
    target: DataAppVizRenderTarget,
    pinnedVersion: number | undefined,
): string => {
    const chartVersionQuery = getChartVersionQuery(target);
    if (chartVersionQuery) return chartVersionQuery;

    return !target.isEmbedded &&
        !target.savedChartUuid &&
        pinnedVersion !== undefined
        ? `?version=${pinnedVersion}`
        : '';
};

const isTargetReady = (
    projectUuid: string | undefined,
    dataAppVizUuid: string | null,
    target: DataAppVizRenderTarget,
): boolean =>
    !!projectUuid &&
    dataAppVizUuid !== null &&
    (!target.isEmbedded || !!target.savedChartUuid);

const shouldRetryDataAppVizRenderQuery = (
    failureCount: number,
    error: ApiError,
): boolean => {
    if (error.error.statusCode === 403 || error.error.statusCode === 404) {
        return false;
    }

    return failureCount < DATA_APP_VIZ_RENDER_MAX_RETRIES;
};

const getRenderMetadataQueryKey = (
    projectUuid: string | undefined,
    dataAppVizUuid: string | null,
    target: DataAppVizRenderTarget,
    pinnedVersion: number | undefined,
) => [
    'data-app-viz-render-metadata',
    projectUuid,
    dataAppVizUuid,
    target.isEmbedded ? 'embed' : 'registered',
    target.savedChartUuid,
    target.chartVersionUuid,
    pinnedVersion,
];

export const useDataAppVizRenderMetadata = (
    projectUuid: string | undefined,
    dataAppVizUuid: string | null,
    target: DataAppVizRenderTarget,
    pinnedVersion?: number,
) =>
    useQuery<DataAppVizRenderMetadata, ApiError>({
        queryKey: getRenderMetadataQueryKey(
            projectUuid,
            dataAppVizUuid,
            target,
            pinnedVersion,
        ),
        queryFn: () =>
            lightdashApi<ApiDataAppVizRenderMetadataResponse['results']>({
                method: 'GET',
                url: `${getRenderBaseUrl(
                    projectUuid!,
                    dataAppVizUuid!,
                    target,
                )}/render-metadata${getRenderMetadataQuery(
                    target,
                    pinnedVersion,
                )}`,
            }),
        enabled: isTargetReady(projectUuid, dataAppVizUuid, target),
        retry: shouldRetryDataAppVizRenderQuery,
        refetchInterval: (metadata) =>
            metadata?.latestBuildInProgress
                ? DATA_APP_VIZ_RENDER_POLL_INTERVAL_MS
                : false,
    });

export const useDataAppVizPreviewToken = (
    projectUuid: string | undefined,
    dataAppVizUuid: string | null,
    version: number | undefined,
    target: DataAppVizRenderTarget,
    pinnedVersion?: number,
) => {
    const queryClient = useQueryClient();
    return useQuery<string, ApiError>({
        queryKey: [
            'data-app-viz-preview-token',
            projectUuid,
            dataAppVizUuid,
            version,
            target.isEmbedded ? 'embed' : 'registered',
            target.savedChartUuid,
            target.chartVersionUuid,
        ],
        queryFn: async () => {
            const { token } = await lightdashApi<
                ApiDataAppVizPreviewTokenResponse['results']
            >({
                method: 'GET',
                url: `${getRenderBaseUrl(
                    projectUuid!,
                    dataAppVizUuid!,
                    target,
                )}/versions/${version}/preview-token${getChartVersionQuery(
                    target,
                )}`,
            });
            return token;
        },
        enabled:
            isTargetReady(projectUuid, dataAppVizUuid, target) &&
            version !== undefined &&
            version > 0,
        retry: shouldRetryDataAppVizRenderQuery,
        onError: (error) => {
            queryClient.getDefaultOptions().queries?.onError?.(error);


            if (error.error.statusCode === 403 && target.savedChartUuid) {
                void queryClient.invalidateQueries(
                    {
                        queryKey: getRenderMetadataQueryKey(
                            projectUuid,
                            dataAppVizUuid,
                            target,
                            pinnedVersion,
                        ),
                        exact: true,
                    },
                    { cancelRefetch: false },
                );
            }
        },
        refetchInterval: (_data, query) =>
            getPreviewTokenRefetchInterval(query.state.error),
        ...previewTokenQueryOptions,
    });
};
