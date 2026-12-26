// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type ApiError,
    type ApiInstallRegistryChartTypeResponse,
} from '@lightdash/common';
import { useMutation, useQueryClient } from '@tanstack/react-query-v4';
import { lightdashApi } from '../../../api';
import useToaster from '../../../hooks/toaster/useToaster';
import { captureChartTypeError } from '../utils/captureChartTypeError';

type InstallRegistryChartTypeParams = {
    projectUuid: string;
    chartSlug: string;

    upgradeConsumingCharts?: boolean;
};

type InstallRegistryChartTypeResult =
    ApiInstallRegistryChartTypeResponse['results'];

const installRegistryChartType = ({
    projectUuid,
    chartSlug,
    upgradeConsumingCharts,
}: InstallRegistryChartTypeParams) =>
    lightdashApi<InstallRegistryChartTypeResult>({
        method: 'POST',
        url: `/ee/projects/${projectUuid}/apps/registry/charts/${chartSlug}/install`,
        body: JSON.stringify({
            upgradeConsumingCharts: upgradeConsumingCharts === true,
        }),
    });

export const useInstallRegistryChartType = () => {
const shuziBiLocale = shuziBiUseLocale();

    const queryClient = useQueryClient();
    const { showToastSuccess, showToastApiError } = useToaster();
    return useMutation<
        InstallRegistryChartTypeResult,
        ApiError,
        InstallRegistryChartTypeParams
    >({
        mutationFn: installRegistryChartType,
        onSuccess: (result, { projectUuid }) => {
            void queryClient.invalidateQueries({
                queryKey: ['registry-chart-types', projectUuid],
            });
            void queryClient.invalidateQueries({
                queryKey: ['data-app-vizs'],
            });
            showToastSuccess({
                title:
                    result.action === 'upgraded'
                        ? 'Chart type upgraded'
                        : 'Chart type installed',
                subtitle:
                    result.upgradedChartCount > 0
                        ? `${result.upgradedChartCount} saved chart${
                              result.upgradedChartCount === 1 ? '' : 's'
                          } moved to the new version`
                        : undefined,
            });
        },
        onError: (apiError, { projectUuid, chartSlug }) => {
            captureChartTypeError('chartTypeInstall', apiError, {
                projectUuid,
                chartSlug,
            });
            showToastApiError({
                title: shuziBiTranslate("lightdash:ui_failed_to_install_chart_type_72f8a87b"),
                apiError: apiError.error,
            });
        },
    });
};
