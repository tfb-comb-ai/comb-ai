// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type DashboardTab } from '@lightdash/common';
import { Button, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconPencil } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineModal from '../../components/common/MantineModal';

type EditProps = {
    opened: boolean;
    onClose: () => void;
    tab: DashboardTab;
    onConfirm: (tabName: string, tabUuid: string) => void;
};

export const TabEditModal: FC<EditProps> = ({
    opened,
    onClose,
    tab,
    onConfirm,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const form = useForm<{ newTabName: string }>({
        initialValues: {
            newTabName: tab.name,
        },
    });

    const handleConfirm = form.onSubmit(({ newTabName }) => {
        onConfirm(newTabName, tab.uuid);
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
            title={shuziBiTranslate("lightdash:ui_edit_your_tab_e8c490fb")}
            icon={IconPencil}
            size="sm"
            actions={
                <Button
                    type="submit"
                    form="edit-tab-form"
                    disabled={!form.isValid()}
                > <ShuziBiText i18nKey="lightdash:ui_update_9f89304e" /> </Button>
            }
        >
            <form id="edit-tab-form" onSubmit={handleConfirm}>
                <TextInput
                    label={shuziBiTranslate("lightdash:ui_tab_name_6215454b")}
                    placeholder={shuziBiTranslate("lightdash:ui_name_your_tab_ef1bc11c")}
                    data-autofocus
                    required
                    {...form.getInputProps('newTabName')}
                />
            </form>
        </MantineModal>
    );
};
