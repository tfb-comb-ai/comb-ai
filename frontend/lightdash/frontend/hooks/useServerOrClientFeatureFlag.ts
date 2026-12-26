// @ts-nocheck
import { type ApiError, type FeatureFlag } from '@lightdash/common';
import { useQuery, type QueryClient } from '@tanstack/react-query-v4';
import { lightdashApi } from '../api';

const FEATURE_FLAG_QUERY_KEY = 'feature-flag';








export const refetchFeatureFlags = (queryClient: QueryClient) =>
    queryClient.refetchQueries({
        queryKey: [FEATURE_FLAG_QUERY_KEY],
        type: 'all',
    });






export const useServerFeatureFlag = (
    featureFlagId: string,
    options?: { retry?: number | boolean; enabled?: boolean },
) => {
    return useQuery<FeatureFlag, ApiError>(
        [FEATURE_FLAG_QUERY_KEY, featureFlagId],
        () => {
            return lightdashApi<FeatureFlag>({
                url: `/feature-flag/${featureFlagId}`,
                version: 'v2',
                method: 'GET',
                body: undefined,
            });
        },
        {
            retry: options?.retry ?? false,
            enabled: options?.enabled ?? true,
            refetchOnMount: false,
        },
    );
};
