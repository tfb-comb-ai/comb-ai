// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import {
    getErrorMessage,
    isSummaryExploreError,
    RenameType,
    type ApiError,
    type ApiJobScheduledResponse,
    type ApiRenameChartBody,
} from '@lightdash/common';
import {
    Button,
    Checkbox,
    Highlight,
    Loader,
    Select,
    Stack,
    Text,
    type ModalProps,
} from '@mantine/core';
import { IconArrowsExchange } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query-v4';
import { useMemo, useState, type FC } from 'react';
import { lightdashApi } from '../../../api';
import { pollJobStatus } from '../../../features/scheduler/hooks/useScheduler';
import useToaster from '../../../hooks/toaster/useToaster';
import { useExplores } from '../../../hooks/useExplores';
import useApp from '../../../providers/App/useApp';
import Callout from '../Callout';
import MantineModal from '../MantineModal';

const renameChartExplore = async ({
    projectUuid,
    chartUuid,
    from,
    to,
    fixAll,
}: {
    projectUuid: string;
    chartUuid: string;
    from: string;
    to: string;
    fixAll: boolean;
}) => {
    return lightdashApi<ApiJobScheduledResponse['results']>({
        url: `/projects/${projectUuid}/rename/chart/${chartUuid}`,
        method: 'POST',
        body: JSON.stringify({
            from,
            to,
            fixAll,
            type: RenameType.MODEL,
        } satisfies ApiRenameChartBody),
    });
};

interface ChangeChartExploreModalProps extends Pick<
    ModalProps,
    'opened' | 'onClose'
> {
    projectUuid: string;
    chartUuid: string;
    currentExploreName: string;
    hasUnsavedChanges: boolean;
    candidateExploreNames?: string[];
}

const FORM_ID = 'change-chart-explore-form';

const ChangeChartExploreModal: FC<ChangeChartExploreModalProps> = ({
    opened,
    onClose,
    projectUuid,
    chartUuid,
    currentExploreName,
    hasUnsavedChanges,
    candidateExploreNames,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const queryClient = useQueryClient();
    const { user } = useApp();
    const [selectedExplore, setSelectedExplore] = useState<string | null>(null);
    const [fixAll, setFixAll] = useState(false);
    const [search, setSearch] = useState('');
    const { showToastSuccess, showToastError, showToastInfo } = useToaster();

    const userCanUpdateProject =
        user.data?.ability.can(
            'update',
            subject('Project', {
                organizationUuid: user.data?.organizationUuid,
                projectUuid,
            }),
        ) ?? false;

    const { data: explores, isLoading: isLoadingExplores } = useExplores(
        projectUuid,
        true,
    );

    const exploreOptions = useMemo(() => {
        const candidateSet = candidateExploreNames
            ? new Set(candidateExploreNames)
            : undefined;
        return (explores ?? [])
            .reduce<{ value: string; label: string }[]>((acc, e) => {
                if (
                    !isSummaryExploreError(e) &&
                    (candidateSet === undefined || candidateSet.has(e.name))
                ) {
                    acc.push({ value: e.name, label: e.label ?? e.name });
                }
                return acc;
            }, [])
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [candidateExploreNames, explores]);

    const { mutateAsync: rename, isLoading: isRenaming } = useMutation<
        ApiJobScheduledResponse['results'],
        ApiError,
        { from: string; to: string; fixAll: boolean }
    >({
        mutationKey: ['change-chart-explore', chartUuid],
        mutationFn: (data) =>
            renameChartExplore({
                projectUuid,
                chartUuid,
                ...data,
            }),
    });

    const isSameExplore = selectedExplore === currentExploreName;
    const canSubmit = !!selectedExplore && !isSameExplore && !isRenaming;

    const handleClose = () => {
        setSelectedExplore(null);
        setFixAll(false);
        setSearch('');
        onClose();
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedExplore || isSameExplore) return;

        const fixAllAllowed = fixAll && userCanUpdateProject;

        try {
            const result = await rename({
                from: currentExploreName,
                to: selectedExplore,
                fixAll: fixAllAllowed,
            });

            showToastSuccess({
                key: 'change_chart_explore_toast',
                title: shuziBiTranslate("lightdash:template_05520a582371", {v0: String(selectedExplore)}),
            });

            if (fixAllAllowed && result?.jobId) {
                showToastInfo({
                    key: 'change_chart_explore_fixall_toast',
                    title: shuziBiTranslate("lightdash:template_f7f84a904074", {v0: String(currentExploreName)}),
                });
                pollJobStatus(result.jobId)
                    .then((status) => {
                        const totalCharts =
                            status?.results?.charts?.length || 0;
                        showToastSuccess({
                            key: 'change_chart_explore_fixall_toast',
                            title: shuziBiTranslate("lightdash:template_7bcd609654e0", {v0: String(totalCharts), v1: String((totalCharts === 1 ? '' : 's'))}),
                        });
                    })
                    .catch((jobError) => {
                        showToastError({
                            key: 'change_chart_explore_fixall_toast',
                            title: shuziBiTranslate("lightdash:ui_unable_to_update_other_charts_61415864"),
                            subtitle: getErrorMessage(jobError),
                        });
                    });
            }

            handleClose();
            await queryClient.invalidateQueries(['saved_query', chartUuid]);
            await queryClient.resetQueries({
                predicate: (query) =>
                    query.queryKey[0] === 'dashboard_chart_ready_query' &&
                    query.queryKey[2] === chartUuid,
            });
        } catch (error) {
            const apiError = error as ApiError;
            showToastError({
                key: 'change_chart_explore_toast',
                title: shuziBiTranslate("lightdash:ui_unable_to_change_explore_ea9ab263"),
                subtitle: apiError?.error?.message,
            });
        }
    };

    return (
        <MantineModal
            opened={opened}
            onClose={handleClose}
            title={shuziBiTranslate("lightdash:ui_change_explore_00f8c017")}
            icon={IconArrowsExchange}
            actions={
                <Button
                    type="submit"
                    form={FORM_ID}
                    disabled={!canSubmit}
                    loading={isRenaming}
                > <ShuziBiText i18nKey="lightdash:ui_change_explore_00f8c017" /> </Button>
            }
        >
            <form id={FORM_ID} onSubmit={handleSubmit}>
                <Stack>
                    {hasUnsavedChanges && (
                        <Callout variant="warning"> <ShuziBiText i18nKey="lightdash:ui_you_have_unsaved_changes_to_this_chart_they_will_be_discarded_when_the_explore_is_changed_deed3642" /> </Callout>
                    )}

                    <Text fz="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_change_which_explore_this_chart_uses_all_field_references_will_be_remapped_to_the_new_explore_8a5f7129" /> </Text>

                    <Text fz="sm"> <ShuziBiText i18nKey="lightdash:ui_current_explore_3aa5681f" />{' '}
                        <Text span fw={600}>
                            {currentExploreName}
                        </Text>
                    </Text>

                    {isLoadingExplores ? (
                        <Loader size="sm" />
                    ) : (
                        <Select
                            label={shuziBiTranslate("lightdash:ui_new_explore_6044c65f")}
                            placeholder={shuziBiTranslate("lightdash:ui_select_an_explore_085399a4")}
                            data={exploreOptions}
                            value={selectedExplore}
                            onChange={setSelectedExplore}
                            searchable
                            searchValue={search}
                            onSearchChange={setSearch}
                            renderOption={({ option }) => (
                                <Highlight
                                    highlight={search}
                                    fz="sm"
                                    color="yellow"
                                >
                                    {option.label}
                                </Highlight>
                            )}
                            required
                            error={
                                isSameExplore
                                    ? 'Please select a different explore'
                                    : undefined
                            }
                        />
                    )}

                    {userCanUpdateProject && (
                        <Checkbox
                            size="xs"
                            label={shuziBiTranslate("lightdash:ui_also_update_all_other_charts_using_this_explore_f0034d24")}
                            checked={fixAll}
                            onChange={(e) => setFixAll(e.currentTarget.checked)}
                        />
                    )}
                </Stack>
            </form>
        </MantineModal>
    );
};

export default ChangeChartExploreModal;
