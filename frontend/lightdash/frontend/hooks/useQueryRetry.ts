// @ts-nocheck
import type { ApiError } from '@lightdash/common';
import { useMemo } from 'react';
import useApp from '../providers/App/useApp';
import { shouldRetryQuery } from '../providers/ReactQuery/createQueryClient';

const MAX_SERVER_ERROR_RETRIES = 3;



export const CHART_RESULTS_ERROR_NAME = 'ChartResultsError';

const is5xxError = (error: unknown): boolean => {
    const statusCode = (error as Partial<ApiError>)?.error?.statusCode;
    return statusCode !== undefined && statusCode >= 500 && statusCode < 600;
};

const isSynthesizedClientError = (error: unknown): boolean =>
    (error as Partial<ApiError>)?.error?.name === CHART_RESULTS_ERROR_NAME;






export const getRetryConfig = (retryEnabled: boolean) =>
    retryEnabled
        ? {
              retry: (failureCount: number, error: unknown) =>
                  shouldRetryQuery(failureCount, error) ||
                  (failureCount < MAX_SERVER_ERROR_RETRIES &&
                      is5xxError(error) &&
                      !isSynthesizedClientError(error)),
          }
        : {};

export const useQueryRetryConfig = () => {
    const { health } = useApp();
    const retryEnabled =
        health.data?.query.retryQueryOnTransientErrors ?? false;

    return useMemo(() => getRetryConfig(retryEnabled), [retryEnabled]);
};
