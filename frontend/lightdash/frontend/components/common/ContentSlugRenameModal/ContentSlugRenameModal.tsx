// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ContentType,
    generateSlug,
    type ApiError,
    type ApiSuccessEmpty,
    type ContentSlugRenameRequest,
} from '@lightdash/common';
import { Button, Paper, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconLink } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query-v4';
import { zod4Resolver as zodResolver } from 'mantine-form-zod-resolver';
import { type FC } from 'react';
import { z } from 'zod';
import { lightdashApi } from '../../../api';
import useToaster from '../../../hooks/toaster/useToaster';
import { invalidateContent } from '../../../hooks/useContent';
import MantineModal from '../MantineModal';
import classes from './ContentSlugRenameModal.module.css';

type Props = {
    opened: boolean;
    onClose: () => void;
    onRenamed: (slug: string) => void;
    projectUuid: string;
    projectUrlIdentifier: string;
    currentSlug: string;
    resourceType: ContentType.CHART | ContentType.DASHBOARD;
};

const ContentSlugRenameModal: FC<Props> = ({
    opened,
    onClose,
    onRenamed,
    projectUuid,
    projectUrlIdentifier,
    currentSlug,
    resourceType,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const queryClient = useQueryClient();
    const resourceLabel =
        resourceType === ContentType.CHART ? 'Chart' : 'Dashboard';
    const formId = `${resourceType}-slug-rename-form`;
    const { showToastSuccess } = useToaster();
    const form = useForm({
        initialValues: { slug: currentSlug },
        validate: zodResolver(
            z.object({
                slug: z
                    .string()
                    .trim()
                    .min(1, 'Enter a slug')
                    .max(255, 'Slugs must be 255 characters or fewer')
                    .refine(
                        (value) => generateSlug(value) === value,
                        'Use lowercase letters, numbers, and hyphens only',
                    )
                    .refine(
                        (value) => value !== currentSlug,
                        'Enter a different slug',
                    ),
            }),
        ),
    });

    const renameMutation = useMutation<
        ApiSuccessEmpty['results'],
        ApiError,
        ContentSlugRenameRequest
    >(
        (body) =>
            lightdashApi<ApiSuccessEmpty['results']>({
                url: `/projects/${projectUuid}/slugs/rename`,
                method: 'POST',
                body: JSON.stringify(body),
            }),
        {
            onSuccess: async (_, { to }) => {
                await Promise.all([
                    invalidateContent(queryClient, projectUuid),
                    queryClient.invalidateQueries([
                        resourceType === ContentType.CHART
                            ? 'saved_query'
                            : 'saved_dashboard_query',
                    ]),
                ]);
                showToastSuccess({
                    title: shuziBiTranslate("lightdash:template_6eebb8d6fa59", {v0: String(resourceLabel)}),
                });
                onRenamed(to);
            },
            onError: ({ error }) => {
                form.setFieldError('slug', error.message);
            },
        },
    );

    const newSlug = form.values.slug.trim();
    const contentPath =
        resourceType === ContentType.CHART
            ? `saved/${newSlug}/view`
            : `dashboards/${newSlug}`;
    const newUrl = `${window.location.origin}/projects/${projectUrlIdentifier}/${contentPath}`;

    const handleSubmit = form.onSubmit(({ slug }) => {
        renameMutation.mutate({
            resourceType,
            from: currentSlug,
            to: slug.trim(),
        });
    });

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_change_url_slug_c409554c")}
            icon={IconLink}
            size="lg"
            cancelDisabled={renameMutation.isLoading}
            actions={
                <Button
                    type="submit"
                    form={formId}
                    loading={renameMutation.isLoading}
                    disabled={!form.isDirty()}
                > <ShuziBiText i18nKey="lightdash:ui_change_slug_06542a10" /> </Button>
            }
        >
            <form id={formId} onSubmit={handleSubmit}>
                <Stack gap="md">
                    <Text size="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_change_the_last_part_of_this_261b641c" /> {resourceType}<ShuziBiText i18nKey="lightdash:ui_s_url_existing_links_will_keep_working_e04ff620" /> </Text>
                    <TextInput
                        label={shuziBiTranslate("lightdash:ui_new_slug_ee843af7")}
                        description={shuziBiTranslate("lightdash:ui_lowercase_letters_numbers_and_hyphens_dcfcb9c0")}
                        data-autofocus
                        maxLength={255}
                        disabled={renameMutation.isLoading}
                        onFocus={(event) => event.currentTarget.select()}
                        {...form.getInputProps('slug')}
                    />
                    <Stack gap="xs">
                        <Text size="sm" fw={500}> <ShuziBiText i18nKey="lightdash:ui_url_preview_3ab6f4f4" /> </Text>
                        <Paper withBorder p="sm">
                            <Text
                                component="code"
                                size="xs"
                                className={classes.urlPreview}
                            >
                                {newUrl}
                            </Text>
                        </Paper>
                    </Stack>
                </Stack>
            </form>
        </MantineModal>
    );
};

export default ContentSlugRenameModal;
