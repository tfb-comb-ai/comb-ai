// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type ApiError, type TogglePinnedItemInfo } from '@lightdash/common';
import { useMutation, useQueryClient } from '@tanstack/react-query-v4';
import { lightdashApi } from '../../api';
import useToaster from '../toaster/useToaster';

const updateChartPinning = async (data: { uuid: string }) =>
    lightdashApi<TogglePinnedItemInfo>({
        url: `/saved/${data.uuid}/pinning`,
        method: 'PATCH',
        body: JSON.stringify({}),
    });

export const useChartPinningMutation = () => {
const shuziBiLocale = shuziBiUseLocale();

    const queryClient = useQueryClient();
    const { showToastApiError, showToastSuccess } = useToaster();
    return useMutation<TogglePinnedItemInfo, ApiError, { uuid: string }>(
        updateChartPinning,
        {
            mutationKey: ['chart_pinning_update'],
            onSuccess: async (savedChart, variables) => {
                await queryClient.invalidateQueries([
                    'saved_query',
                    variables.uuid,
                ]);
                await queryClient.invalidateQueries(['pinned_items']);
                await queryClient.invalidateQueries(['spaces']);
                await queryClient.invalidateQueries([
                    'space',
                    savedChart.projectUuid,
                    savedChart.spaceUuid,
                ]);
                await queryClient.invalidateQueries([
                    'most-popular-and-recently-updated',
                ]);
                await queryClient.invalidateQueries(['content']);
                if (savedChart.isPinned) {
                    showToastSuccess({
                        title: shuziBiTranslate("lightdash:ui_success_chart_was_pinned_to_homepage_8dd67501"),
                    });
                } else {
                    showToastSuccess({
                        title: shuziBiTranslate("lightdash:ui_success_chart_was_unpinned_from_homepage_d2a2d8fe"),
                    });
                }
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_pin_chart_b2a8218f"),
                    apiError: error,
                });
            },
        },
    );
};
