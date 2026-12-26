// @ts-nocheck
import {
    type ApiError,
    type ApiListRegistryChartTypesResponse,
} from '@lightdash/common';
import { useQuery } from '@tanstack/react-query-v4';
import { lightdashApi } from '../../../api';
import { captureChartTypeError } from '../utils/captureChartTypeError';

const getRegistryChartTypes = async (projectUuid: string) => {
    try {
        return await lightdashApi<ApiListRegistryChartTypesResponse['results']>(
            {
                method: 'GET',
                url: `/ee/projects/${projectUuid}/apps/registry/charts`,
                body: undefined,
            },
        );
    } catch (e) {
        captureChartTypeError('chartTypeLibraryLoad', e, { projectUuid });
        throw e;
    }
};





export const useRegistryChartTypes = (
    projectUuid: string | undefined,
    enabled: boolean,
) =>
    useQuery<ApiListRegistryChartTypesResponse['results'], ApiError>({
        queryKey: ['registry-chart-types', projectUuid],
        queryFn: () => getRegistryChartTypes(projectUuid!),
        enabled: !!projectUuid && enabled,
        staleTime: 5 * 60 * 1000,
        retry: false,
        refetchOnWindowFocus: false,
    });
