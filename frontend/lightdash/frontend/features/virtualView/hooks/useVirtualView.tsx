// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type ApiCreateVirtualView,
    type ApiError,
    type ApiSuccessEmpty,
    type CreateVirtualViewPayload,
    type UpdateVirtualViewPayload,
} from '@lightdash/common';
import { IconArrowRight } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query-v4';
import { useNavigate } from 'react-router';
import { lightdashApi } from '../../../api';
import useToaster from '../../../hooks/toaster/useToaster';

const createVirtualView = async ({
    projectUuid,
    name,
    sql,
    columns,
    parameterValues,
}: {
    projectUuid: string;
} & CreateVirtualViewPayload) =>
    lightdashApi<ApiCreateVirtualView['results']>({
        url: `/projects/${projectUuid}/sqlRunner/virtual-view`,
        method: 'POST',
        body: JSON.stringify({
            name,
            sql,
            columns,
            parameterValues,
        }),
    });




export const useCreateVirtualView = ({
    projectUuid,
}: {
    projectUuid: string;
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const queryClient = useQueryClient();
    const { showToastSuccess, showToastApiError } = useToaster();
    return useMutation<
        ApiCreateVirtualView['results'],
        ApiError,
        {
            projectUuid: string;
        } & CreateVirtualViewPayload
    >({
        mutationFn: createVirtualView,
        onSuccess: async (data) => {
            await queryClient.invalidateQueries({ queryKey: ['tables'] });
            showToastSuccess({
                title: shuziBiTranslate("lightdash:ui_success_virtual_view_created_3e68aa4b"),
                action: {
                    children: 'Query from new virtual view',
                    icon: IconArrowRight,
                    onClick: () => {
                        window.open(
                            `/projects/${projectUuid}/tables/${data.name}`,
                            '_blank',
                        );
                    },
                },
            });
        },
        onError: ({ error }) => {
            showToastApiError({
                title: shuziBiTranslate("lightdash:ui_error_creating_virtual_view_8919b718"),
                apiError: error,
            });
        },
    });
};

const updateVirtualView = async ({
    exploreName,
    projectUuid,
    name,
    sql,
    columns,
    parameterValues,
}: {
    exploreName: string;
    projectUuid: string;
} & UpdateVirtualViewPayload) =>
    lightdashApi<ApiCreateVirtualView['results']>({
        url: `/projects/${projectUuid}/sqlRunner/virtual-view/${exploreName}`,
        method: 'PUT',
        body: JSON.stringify({
            name,
            sql,
            columns,
            parameterValues,
        }),
    });

export const useUpdateVirtualView = (projectUuid: string) => {
const shuziBiLocale = shuziBiUseLocale();

    const queryClient = useQueryClient();
    const { showToastSuccess, showToastError } = useToaster();
    return useMutation<
        ApiCreateVirtualView['results'],
        ApiError,
        { projectUuid: string; exploreName: string } & UpdateVirtualViewPayload
    >({
        mutationFn: updateVirtualView,
        onSuccess: async ({ name }) => {
            await queryClient.invalidateQueries({
                queryKey: ['tables', projectUuid, 'filtered'],
            });
            await queryClient.invalidateQueries({
                queryKey: ['tables', name, projectUuid],
            });
            showToastSuccess({
                title: shuziBiTranslate("lightdash:ui_success_virtual_view_updated_4ace8b04"),
            });
        },
        onError: () => {
            showToastError({
                title: shuziBiTranslate("lightdash:ui_error_updating_virtual_view_29ec56e6"),
            });
        },
    });
};

const deleteVirtualView = async ({
    projectUuid,
    name,
}: {
    projectUuid: string;
    name: string;
}) =>
    lightdashApi<ApiSuccessEmpty>({
        url: `/projects/${projectUuid}/sqlRunner/virtual-view/${name}`,
        method: 'DELETE',
        body: undefined,
    });

export const useDeleteVirtualView = (projectUuid: string) => {
const shuziBiLocale = shuziBiUseLocale();

    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { showToastSuccess, showToastError } = useToaster();
    return useMutation<
        ApiSuccessEmpty,
        ApiError,
        { projectUuid: string; name: string }
    >({
        mutationFn: deleteVirtualView,
        onSuccess: async () => {
            await queryClient.invalidateQueries({
                queryKey: ['tables', projectUuid, 'filtered'],
            });

            showToastSuccess({
                title: shuziBiTranslate("lightdash:ui_success_virtual_view_deleted_676e53c0"),
            });

            void navigate(`/projects/${projectUuid}/tables`);
        },
        onError: () => {
            showToastError({
                title: shuziBiTranslate("lightdash:ui_error_deleting_virtual_view_3497762d"),
            });
        },
    });
};
