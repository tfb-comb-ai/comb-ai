// @ts-nocheck
import { type ApiError, type DataAppViz } from '@lightdash/common';
import { useQuery } from '@tanstack/react-query-v4';
import { lightdashApi } from '../../../api';

const getDataAppVisualization = async (
    projectUuid: string,
    dataAppVizUuid: string,
    version: number | null,
): Promise<DataAppViz> =>
    lightdashApi<DataAppViz>({
        method: 'GET',
        url: `/ee/projects/${projectUuid}/apps/visualizations/${dataAppVizUuid}${
            version === null ? '' : `?version=${version}`
        }`,
        body: undefined,
    });






export const useDataAppVisualization = (
    projectUuid: string | undefined,
    dataAppVizUuid: string | null,
    version: number | null,
) =>
    useQuery<DataAppViz, ApiError>({
        queryKey: ['data-app-viz', projectUuid, dataAppVizUuid, version],
        queryFn: () =>
            getDataAppVisualization(projectUuid!, dataAppVizUuid!, version),
        enabled: !!projectUuid && dataAppVizUuid !== null,


        keepPreviousData: dataAppVizUuid !== null,
    });
