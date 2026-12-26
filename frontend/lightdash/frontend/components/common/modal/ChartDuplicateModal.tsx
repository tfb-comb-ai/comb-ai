// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type SavedChart } from '@lightdash/common';
import {
    Button,
    Stack,
    Textarea,
    TextInput,
    type ModalProps,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconCopy } from '@tabler/icons-react';
import { useEffect, type FC } from 'react';
import { useContentAuthoringEnabled } from '../../../hooks/useContentAuthoringEnabled';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import {
    useDuplicateChartMutation,
    useSavedQuery,
} from '../../../hooks/useSavedQuery';
import MantineModal from '../MantineModal';

interface ChartDuplicateModalProps extends ModalProps {
    uuid: string;
    onConfirm?: (savedChart: SavedChart) => void;
}

type FormState = Pick<SavedChart, 'name' | 'description'>;

const ChartDuplicateModal: FC<ChartDuplicateModalProps> = ({
    uuid,
    onConfirm,
    ...modalProps
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const authoringEnabled = useContentAuthoringEnabled();
    const projectUuid = useProjectUuid();
    const { mutateAsync: duplicateChart, isLoading: isUpdating } =
        useDuplicateChartMutation({
            showRedirectButton: true,
        });
    const { data: savedQuery, isInitialLoading } = useSavedQuery({
        uuidOrSlug: uuid,
        projectUuid,
    });

    const form = useForm<FormState>();

    useEffect(() => {
        if (!savedQuery) return;

        const initialValues = {
            name: `Copy of ${savedQuery.name}`,
            description: savedQuery.description,
        };

        if (!form.initialized) {
            form.initialize(initialValues);
        } else {
            form.setInitialValues(initialValues);
            form.setValues(initialValues);
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [savedQuery]);

    const isLoading =
        isInitialLoading || !savedQuery || !form.initialized || isUpdating;

    const handleConfirm = form.onSubmit(async (data) => {
        const updatedChart = await duplicateChart({
            uuid: uuid,
            name: data.name,
            description: data.description,
        });

        onConfirm?.(updatedChart);
    });

    if (!authoringEnabled) return null;

    return (
        <MantineModal
            opened={modalProps.opened}
            onClose={modalProps.onClose}
            title={shuziBiTranslate("lightdash:ui_duplicate_chart_20e814d8")}
            icon={IconCopy}
            actions={
                <Button
                    disabled={!form.isValid()}
                    loading={isLoading}
                    type="submit"
                    form="duplicate-chart-form"
                > <ShuziBiText i18nKey="lightdash:ui_create_duplicate_2310966b" /> </Button>
            }
        >
            <form
                id="duplicate-chart-form"
                title={shuziBiTranslate("lightdash:ui_duplicate_chart_20e814d8")}
                onSubmit={handleConfirm}
            >
                <Stack>
                    <TextInput
                        label={shuziBiTranslate("lightdash:ui_chart_name_381f5787")}
                        required
                        placeholder={shuziBiTranslate("lightdash:ui_eg_how_many_weekly_active_users_do_we_have_a7c511d9")}
                        disabled={isLoading}
                        {...form.getInputProps('name')}
                        value={form.values.name ?? ''}
                    />

                    <Textarea
                        label={shuziBiTranslate("lightdash:ui_chart_description_19ba08c6")}
                        placeholder={shuziBiTranslate("lightdash:ui_a_few_words_to_give_your_team_some_context_eff74e43")}
                        disabled={isLoading}
                        autosize
                        maxRows={3}
                        {...form.getInputProps('description')}
                        value={form.values.description ?? ''}
                    />
                </Stack>
            </form>
        </MantineModal>
    );
};

export default ChartDuplicateModal;
