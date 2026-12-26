// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type ApiError,
    type ApiOrganizationDesign,
    type ApiOrganizationDesignFile,
    type ApiOrganizationDesignFileResponse,
    type ApiOrganizationDesignResponse,
    type ApiOrganizationDesignsResponse,
    type CreateOrganizationDesignRequest,
    type OrganizationDesignFileKind,
    type UpdateOrganizationDesignRequest,
} from '@lightdash/common';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query-v4';
import { lightdashApi } from '../../../api';
import useToaster from '../../../hooks/toaster/useToaster';

const ORG_DESIGNS_QUERY_KEY = 'org_designs';
const ORG_DESIGN_QUERY_KEY = 'org_design';

const listOrganizationDesignsApi = async () =>
    lightdashApi<ApiOrganizationDesignsResponse['results']>({
        url: '/org/designs',
        method: 'GET',
        body: undefined,
    });

const getOrganizationDesignApi = async (designUuid: string) =>
    lightdashApi<ApiOrganizationDesignResponse['results']>({
        url: `/org/designs/${designUuid}`,
        method: 'GET',
        body: undefined,
    });

const createOrganizationDesignApi = async (
    data: CreateOrganizationDesignRequest,
) =>
    lightdashApi<ApiOrganizationDesignResponse['results']>({
        url: '/org/designs',
        method: 'POST',
        body: JSON.stringify(data),
    });

const updateOrganizationDesignApi = async (
    designUuid: string,
    data: UpdateOrganizationDesignRequest,
) =>
    lightdashApi<ApiOrganizationDesignResponse['results']>({
        url: `/org/designs/${designUuid}`,
        method: 'PATCH',
        body: JSON.stringify(data),
    });

const deleteOrganizationDesignApi = async (designUuid: string) =>
    lightdashApi<null>({
        url: `/org/designs/${designUuid}`,
        method: 'DELETE',
        body: undefined,
    });

const setDefaultOrganizationDesignApi = async (designUuid: string) =>
    lightdashApi<ApiOrganizationDesignResponse['results']>({
        url: `/org/designs/${designUuid}/default`,
        method: 'POST',
        body: undefined,
    });






const clearDefaultOrganizationDesignApi = async () =>
    lightdashApi<null>({
        url: '/org/designs/default',
        method: 'DELETE',
        body: undefined,
    });





const uploadDesignFileApi = async (args: {
    designUuid: string;
    file: File;
    kind: OrganizationDesignFileKind;
    filename: string;
}) => {
    const search = new URLSearchParams({
        kind: args.kind,
        filename: args.filename,
    });
    return lightdashApi<ApiOrganizationDesignFileResponse['results']>({
        url: `/org/designs/${args.designUuid}/files?${search.toString()}`,
        method: 'POST',
        body: args.file,
        headers: {
            'Content-Type': args.file.type || 'application/octet-stream',
        },
    });
};

const deleteDesignFileApi = async (args: {
    designUuid: string;
    fileUuid: string;
}) =>
    lightdashApi<null>({
        url: `/org/designs/${args.designUuid}/files/${args.fileUuid}`,
        method: 'DELETE',
        body: undefined,
    });

const deleteAllDesignFilesApi = async (designUuid: string) =>
    lightdashApi<null>({
        url: `/org/designs/${designUuid}/files`,
        method: 'DELETE',
        body: undefined,
    });

export const useOrganizationDesigns = ({
    enabled = true,
}: { enabled?: boolean } = {}) =>
    useQuery<ApiOrganizationDesignsResponse['results'], ApiError>({
        enabled,
        queryKey: [ORG_DESIGNS_QUERY_KEY],
        queryFn: listOrganizationDesignsApi,
    });

export const useOrganizationDesign = (designUuid: string | undefined) =>
    useQuery<ApiOrganizationDesignResponse['results'], ApiError>({
        enabled: Boolean(designUuid),
        queryKey: [ORG_DESIGN_QUERY_KEY, designUuid],
        queryFn: () => getOrganizationDesignApi(designUuid as string),
    });

export const useCreateOrganizationDesign = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<
        ApiOrganizationDesign,
        ApiError,
        CreateOrganizationDesignRequest
    >((data) => createOrganizationDesignApi(data), {
        mutationKey: ['create_org_design'],
        onSuccess: async () => {
            await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);
            showToastSuccess({ title: shuziBiTranslate("lightdash:ui_theme_created_successfully_79d10a09") });
        },
        onError: ({ error }) => {
            showToastApiError({
                title: shuziBiTranslate("lightdash:ui_failed_to_create_theme_63573f5e"),
                apiError: error,
            });
        },
    });
};

export const useUpdateOrganizationDesign = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<
        ApiOrganizationDesign,
        ApiError,
        { designUuid: string; data: UpdateOrganizationDesignRequest }
    >(({ designUuid, data }) => updateOrganizationDesignApi(designUuid, data), {
        mutationKey: ['update_org_design'],
        onSuccess: async (_result, { designUuid }) => {
            await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);
            await queryClient.invalidateQueries([
                ORG_DESIGN_QUERY_KEY,
                designUuid,
            ]);
        },
        onError: ({ error }) => {
            showToastApiError({
                title: shuziBiTranslate("lightdash:ui_failed_to_update_theme_37dca5bd"),
                apiError: error,
            });
        },
    });
};

export const useDeleteOrganizationDesign = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<null, ApiError, string>(
        (designUuid) => deleteOrganizationDesignApi(designUuid),
        {
            mutationKey: ['delete_org_design'],
            onSuccess: async () => {
                await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);
                showToastSuccess({ title: shuziBiTranslate("lightdash:ui_theme_deleted_745683d9") });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_delete_theme_31fb7d5f"),
                    apiError: error,
                });
            },
        },
    );
};

export const useSetDefaultOrganizationDesign = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<ApiOrganizationDesign, ApiError, string>(
        (designUuid) => setDefaultOrganizationDesignApi(designUuid),
        {
            mutationKey: ['set_default_org_design'],
            onSuccess: async () => {
                await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);




                await queryClient.invalidateQueries([ORG_DESIGN_QUERY_KEY]);
                showToastSuccess({ title: shuziBiTranslate("lightdash:ui_default_theme_updated_f79aae90") });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_set_default_theme_16f3b0a7"),
                    apiError: error,
                });
            },
        },
    );
};

export const useClearDefaultOrganizationDesign = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<null, ApiError, void>(
        () => clearDefaultOrganizationDesignApi(),
        {
            mutationKey: ['clear_default_org_design'],
            onSuccess: async () => {
                await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);



                await queryClient.invalidateQueries([ORG_DESIGN_QUERY_KEY]);
                showToastSuccess({ title: shuziBiTranslate("lightdash:ui_default_theme_cleared_be6d9086") });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_clear_default_theme_9ffb7bae"),
                    apiError: error,
                });
            },
        },
    );
};

export const useUploadDesignFile = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<
        ApiOrganizationDesignFile,
        ApiError,
        {
            designUuid: string;
            file: File;
            kind: OrganizationDesignFileKind;
            filename: string;
        }
    >((args) => uploadDesignFileApi(args), {
        mutationKey: ['upload_org_design_file'],
        onSuccess: async (_result, { designUuid, filename }) => {
            await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);
            await queryClient.invalidateQueries([
                ORG_DESIGN_QUERY_KEY,
                designUuid,
            ]);
            showToastSuccess({ title: shuziBiTranslate("lightdash:template_8286b9bdcfc9", {v0: String(filename)}) });
        },
        onError: ({ error }, { filename }) => {
            showToastApiError({
                title: shuziBiTranslate("lightdash:template_0ed89abcda3a", {v0: String(filename)}),
                apiError: error,
            });
        },
    });
};

export const useDeleteDesignFile = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<
        null,
        ApiError,
        { designUuid: string; fileUuid: string }
    >((args) => deleteDesignFileApi(args), {
        mutationKey: ['delete_org_design_file'],
        onSuccess: async (_result, { designUuid }) => {
            await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);
            await queryClient.invalidateQueries([
                ORG_DESIGN_QUERY_KEY,
                designUuid,
            ]);
            showToastSuccess({ title: shuziBiTranslate("lightdash:ui_file_deleted_dd1cafcc") });
        },
        onError: ({ error }) => {
            showToastApiError({
                title: shuziBiTranslate("lightdash:ui_failed_to_delete_file_be5206b5"),
                apiError: error,
            });
        },
    });
};

export const useDeleteAllDesignFiles = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess, showToastApiError } = useToaster();
    const queryClient = useQueryClient();
    return useMutation<null, ApiError, string>(
        (designUuid) => deleteAllDesignFilesApi(designUuid),
        {
            mutationKey: ['delete_all_org_design_files'],
            onSuccess: async (_result, designUuid) => {
                await queryClient.invalidateQueries([ORG_DESIGNS_QUERY_KEY]);
                await queryClient.invalidateQueries([
                    ORG_DESIGN_QUERY_KEY,
                    designUuid,
                ]);
                showToastSuccess({ title: shuziBiTranslate("lightdash:ui_all_files_deleted_77210140") });
            },
            onError: ({ error }) => {
                showToastApiError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_delete_files_a0bbda0e"),
                    apiError: error,
                });
            },
        },
    );
};
