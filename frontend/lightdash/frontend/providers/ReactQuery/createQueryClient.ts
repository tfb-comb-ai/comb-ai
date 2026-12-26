// @ts-nocheck
import { type ApiError } from '@lightdash/common';
import { QueryClient, type DefaultOptions } from '@tanstack/react-query-v4';

const MAX_QUERY_RETRIES = 5;




export const shouldRetryQuery = (
    failureCount: number,
    error: unknown,
): boolean =>
    (error as Partial<ApiError>)?.error?.name === 'NetworkError' &&
    failureCount < MAX_QUERY_RETRIES;

export const getQueryRetryDelay = (attemptIndex: number): number =>
    Math.min(1000 * 2 ** attemptIndex, 8000);

export const createQueryClient = (options?: DefaultOptions) => {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: {
                retry: shouldRetryQuery,
                retryDelay: getQueryRetryDelay,
                staleTime: 30000,
                refetchOnWindowFocus: false,
                onError: async (result) => {
                    // @ts-ignore
                    const { error: { statusCode } = {} } = result;
                    if (statusCode === 401) {
                        await queryClient.invalidateQueries(['health']);
                    }
                },
                networkMode: 'always',
                ...options?.queries,
            },
            mutations: {
                networkMode: 'always',
                ...options?.mutations,
            },
        },
    });

    return queryClient;
};
