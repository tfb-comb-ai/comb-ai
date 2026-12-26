// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type ApiExportChartImageResponse,
    type ApiError,
} from '@lightdash/common';
import { useMutation } from '@tanstack/react-query-v4';
import { lightdashApi } from '../api';
import { downloadImageUrl } from '../components/common/ChartDownload/chartDownloadUtils';
import useToaster from './toaster/useToaster';

type ExportSavedChartImageArgs = {
    chartUuid: string;
    projectUuid: string;
    chartName?: string;
};


const exportSavedChartImage = async ({
    chartUuid,
    projectUuid,
}: ExportSavedChartImageArgs): Promise<string> =>
    lightdashApi<ApiExportChartImageResponse['results']>({
        url: `/saved/${chartUuid}/export?projectUuid=${encodeURIComponent(
            projectUuid,
        )}`,
        method: 'POST',
        body: undefined,
    });


export const useSavedChartImageExport = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastError } = useToaster();

    return useMutation<string, ApiError, ExportSavedChartImageArgs>({
        mutationFn: async (args) => {
            const imageUrl = await exportSavedChartImage(args);
            await downloadImageUrl(imageUrl, args.chartName);
            return imageUrl;
        },
        onError: () => {
            showToastError({ title: shuziBiTranslate("lightdash:ui_unable_to_download_chart_image_9d2c13a7") });
        },
    });
};
