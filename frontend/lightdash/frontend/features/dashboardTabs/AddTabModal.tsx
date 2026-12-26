// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Button, Stack, TextInput, type ModalProps } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconPlus } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineModal from '../../components/common/MantineModal';

type AddProps = Pick<ModalProps, 'opened' | 'onClose'> & {
    onConfirm: (tabName: string) => void;
};

export const AddTabModal: FC<AddProps> = ({ opened, onClose, onConfirm }) => {
const shuziBiLocale = shuziBiUseLocale();

    const form = useForm<{ tabName: string }>();

    const handleConfirm = form.onSubmit(({ tabName }) => {
        onConfirm(tabName);
        form.reset();
    });

    const handleClose = () => {
        form.reset();
        onClose();
    };

    return (
        <MantineModal
            opened={opened}
            onClose={handleClose}
            title={shuziBiTranslate("lightdash:ui_add_new_tab_b866c199")}
            icon={IconPlus}
            size="sm"
            actions={
                <Button
                    type="submit"
                    form="add-tab-form"
                    disabled={!form.isValid()}
                > <ShuziBiText i18nKey="lightdash:ui_add_c5573507" /> </Button>
            }
        >
            <form id="add-tab-form" onSubmit={handleConfirm}>
                <Stack gap="md">
                    <TextInput
                        label={shuziBiTranslate("lightdash:ui_tab_name_6215454b")}
                        placeholder={shuziBiTranslate("lightdash:ui_name_your_tab_ef1bc11c")}
                        data-autofocus
                        required
                        {...form.getInputProps('tabName')}
                    />
                </Stack>
            </form>
        </MantineModal>
    );
};
