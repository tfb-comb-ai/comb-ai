// @ts-nocheck
import { type ApiError, type ApiExploresResults } from '@lightdash/common';
import { useQuery, type UseQueryOptions } from '@tanstack/react-query-v4';
import { lightdashApi } from '../api';
import useQueryError from './useQueryError';
import { useBiLocale } from '@/lightdash/adapter/i18n'; // SHUZI-PATCH

const getExplores = async (
    projectUuid: string,
    filtered?: boolean,
    includePreAggregates?: boolean,
) =>
    lightdashApi<ApiExploresResults>({
        url: `/projects/${projectUuid}/explores?filtered=${
            filtered ? 'true' : 'false'
        }&includePreAggregates=${includePreAggregates ? 'true' : 'false'}`,
        method: 'GET',
        body: undefined,
    });

export const useExplores = (
    projectUuid: string | undefined,
    filtered?: boolean,
    includePreAggregates?: boolean,
    useQueryFetchOptions?: UseQueryOptions<ApiExploresResults, ApiError>,
) => {
    const setErrorResponse = useQueryError();
    const locale = useBiLocale(); // SHUZI-PATCH
    const queryKey = [
        'tables',
        projectUuid,
        filtered ? 'filtered' : 'all',
        includePreAggregates ? 'with-pre-aggregates' : 'without-pre-aggregates',
        locale, // SHUZI-PATCH
    ];
    return useQuery<ApiExploresResults, ApiError>({
        queryKey,
        queryFn: () =>
            getExplores(projectUuid!, filtered, includePreAggregates),
        onError: (result) => setErrorResponse(result),
        retry: false,
        enabled: !!projectUuid,
        ...useQueryFetchOptions,
    });
};
