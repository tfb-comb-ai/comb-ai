// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type ApiContentVerificationResponse,
    type ApiError,
    type ContentVerificationInfo,
} from '@lightdash/common';
import { useMutation, useQueryClient } from '@tanstack/react-query-v4';
import { lightdashApi } from '../api';
import useToaster from './toaster/useToaster';

const verifyChart = async (
    chartUuid: string,
): Promise<ContentVerificationInfo> =>
    lightdashApi<ApiContentVerificationResponse['results']>({
        url: `/saved/${chartUuid}/verification`,
        method: 'POST',
        body: undefined,
    });

const unverifyChart = async (chartUuid: string): Promise<void> => {
    await lightdashApi<null>({
        url: `/saved/${chartUuid}/verification`,
        method: 'DELETE',
        body: undefined,
    });
};

export const useVerifyChartMutation = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();

    return useMutation<ContentVerificationInfo, ApiError, string>(
        (chartUuid) => verifyChart(chartUuid),
        {
            mutationKey: ['chart_verify'],
            onSuccess: async () => {
                await queryClient.invalidateQueries(['spaces']);
                await queryClient.invalidateQueries(['content']);
                await queryClient.invalidateQueries(['saved_query']);
                await queryClient.invalidateQueries([
                    'verified-content-homepage',
                ]);
                await queryClient.invalidateQueries(['verified-content']);
                showToastSuccess({
                    title: shuziBiTranslate("lightdash:ui_chart_verified_ba1eeeba"),
                });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_verify_chart_e24841bd"),
                    apiError: error,
                });
            },
        },
    );
};

export const useUnverifyChartMutation = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();

    return useMutation<void, ApiError, string>(
        (chartUuid) => unverifyChart(chartUuid),
        {
            mutationKey: ['chart_unverify'],
            onSuccess: async () => {
                await queryClient.invalidateQueries(['spaces']);
                await queryClient.invalidateQueries(['content']);
                await queryClient.invalidateQueries(['saved_query']);
                await queryClient.invalidateQueries([
                    'verified-content-homepage',
                ]);
                await queryClient.invalidateQueries(['verified-content']);
                showToastSuccess({
                    title: shuziBiTranslate("lightdash:ui_chart_verification_removed_f361ac1e"),
                });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_remove_chart_verification_0f61b1b1"),
                    apiError: error,
                });
            },
        },
    );
};



const verifyDashboard = async (
    dashboardUuid: string,
): Promise<ContentVerificationInfo> =>
    lightdashApi<ApiContentVerificationResponse['results']>({
        url: `/dashboards/${dashboardUuid}/verification`,
        method: 'POST',
        body: undefined,
    });

const unverifyDashboard = async (dashboardUuid: string): Promise<void> => {
    await lightdashApi<null>({
        url: `/dashboards/${dashboardUuid}/verification`,
        method: 'DELETE',
        body: undefined,
    });
};

export const useVerifyDashboardMutation = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();

    return useMutation<ContentVerificationInfo, ApiError, string>(
        (dashboardUuid) => verifyDashboard(dashboardUuid),
        {
            mutationKey: ['dashboard_verify'],
            onSuccess: async () => {
                await queryClient.invalidateQueries(['spaces']);
                await queryClient.invalidateQueries(['content']);
                await queryClient.invalidateQueries(['dashboards']);
                await queryClient.invalidateQueries(['saved_dashboard_query']);
                await queryClient.invalidateQueries([
                    'verified-content-homepage',
                ]);
                await queryClient.invalidateQueries(['verified-content']);
                showToastSuccess({
                    title: shuziBiTranslate("lightdash:ui_dashboard_verified_3877f38a"),
                });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_verify_dashboard_72a4a858"),
                    apiError: error,
                });
            },
        },
    );
};

const verifyDataApp = async ({
    projectUuid,
    appUuid,
}: {
    projectUuid: string;
    appUuid: string;
}): Promise<ContentVerificationInfo> =>
    lightdashApi<ApiContentVerificationResponse['results']>({
        url: `/ee/projects/${projectUuid}/apps/${appUuid}/verification`,
        method: 'POST',
        body: undefined,
    });

const unverifyDataApp = async ({
    projectUuid,
    appUuid,
}: {
    projectUuid: string;
    appUuid: string;
}): Promise<void> => {
    await lightdashApi<null>({
        url: `/ee/projects/${projectUuid}/apps/${appUuid}/verification`,
        method: 'DELETE',
        body: undefined,
    });
};

export const useVerifyDataAppMutation = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();

    return useMutation<
        ContentVerificationInfo,
        ApiError,
        { projectUuid: string; appUuid: string }
    >(({ projectUuid, appUuid }) => verifyDataApp({ projectUuid, appUuid }), {
        mutationKey: ['data_app_verify'],
        onSuccess: async () => {
            await queryClient.invalidateQueries(['spaces']);
            await queryClient.invalidateQueries(['content']);
            await queryClient.invalidateQueries(['app']);
            await queryClient.invalidateQueries(['verified-content-homepage']);
            await queryClient.invalidateQueries(['verified-content']);
            showToastSuccess({
                title: shuziBiTranslate("lightdash:ui_data_app_verified_0d0e602a"),
            });
        },
        onError: ({ error }) => {
            showToastApiError({
                title: shuziBiTranslate("lightdash:ui_failed_to_verify_data_app_3ae400cd"),
                apiError: error,
            });
        },
    });
};

export const useUnverifyDataAppMutation = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();

    return useMutation<
        void,
        ApiError,
        { projectUuid: string; appUuid: string }
    >(({ projectUuid, appUuid }) => unverifyDataApp({ projectUuid, appUuid }), {
        mutationKey: ['data_app_unverify'],
        onSuccess: async () => {
            await queryClient.invalidateQueries(['spaces']);
            await queryClient.invalidateQueries(['content']);
            await queryClient.invalidateQueries(['app']);
            await queryClient.invalidateQueries(['verified-content-homepage']);
            await queryClient.invalidateQueries(['verified-content']);
            showToastSuccess({
                title: shuziBiTranslate("lightdash:ui_data_app_verification_removed_b1821c27"),
            });
        },
        onError: ({ error }) => {
            showToastApiError({
                title: shuziBiTranslate("lightdash:ui_failed_to_remove_data_app_verification_1b9096f1"),
                apiError: error,
            });
        },
    });
};

export const useUnverifyDashboardMutation = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();

    return useMutation<void, ApiError, string>(
        (dashboardUuid) => unverifyDashboard(dashboardUuid),
        {
            mutationKey: ['dashboard_unverify'],
            onSuccess: async () => {
                await queryClient.invalidateQueries(['spaces']);
                await queryClient.invalidateQueries(['content']);
                await queryClient.invalidateQueries(['dashboards']);
                await queryClient.invalidateQueries(['saved_dashboard_query']);
                await queryClient.invalidateQueries([
                    'verified-content-homepage',
                ]);
                await queryClient.invalidateQueries(['verified-content']);
                showToastSuccess({
                    title: shuziBiTranslate("lightdash:ui_dashboard_verification_removed_e77b14a5"),
                });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_remove_dashboard_verification_b9a1ca0d"),
                    apiError: error,
                });
            },
        },
    );
};
