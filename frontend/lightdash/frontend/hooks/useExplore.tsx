// @ts-nocheck
import { type ApiError, type ApiExploreResults } from '@lightdash/common';
import { useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query-v4'; // SHUZI-PATCH
import { lightdashApi } from '../api';
import { useProjectUuid } from './useProjectUuid';
import useQueryError from './useQueryError';
import { useBiLocale } from '@/lightdash/adapter/i18n'; // SHUZI-PATCH

const getExplore = async (projectUuid: string, exploreId: string) => {
    try {
        return await lightdashApi<ApiExploreResults>({
            url: `/projects/${projectUuid}/explores/${exploreId}`,
            method: 'GET',
        });
    } catch (error) {
        console.error(error);
        throw error;
    }
};

export const useExplore = (
    activeTableName: string | undefined,
    useQueryOptions?: UseQueryOptions<ApiExploreResults, ApiError>,
) => {
    const projectUuid = useProjectUuid();

    return useExploreByProjectUuid(
        activeTableName,
        projectUuid,
        useQueryOptions,
    );
};

export const useExploreByProjectUuid = (
    activeTableName: string | undefined,
    projectUuid: string | undefined,
    useQueryOptions?: UseQueryOptions<ApiExploreResults, ApiError>,
) => {
    const setErrorResponse = useQueryError();
    const locale = useBiLocale(); // SHUZI-PATCH
    const queryClient = useQueryClient(); // SHUZI-PATCH
    const queryKey = ['tables', activeTableName, projectUuid, locale]; // SHUZI-PATCH
    return useQuery<ApiExploreResults, ApiError>({
        queryKey,
        queryFn: () => getExplore(projectUuid!, activeTableName || ''),
        placeholderData: () => queryClient.getQueriesData<ApiExploreResults>({ queryKey: ['tables', activeTableName, projectUuid] }).find(([key, value]) => key.length === 4 && value)?.[1], // SHUZI-PATCH
        enabled: !!activeTableName && !!projectUuid,
        onError: (result) => setErrorResponse(result),
        retry: false,
        ...useQueryOptions,
    });
};
