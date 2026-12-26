// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type DashboardTab } from '@lightdash/common';
import { Button, TextInput, type ModalProps } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconCopy } from '@tabler/icons-react';
import { zod4Resolver as zodResolver } from 'mantine-form-zod-resolver';
import { type FC } from 'react';
import { z } from 'zod';
import MantineModal from '../../components/common/MantineModal';

type DuplicateTabModalProps = ModalProps & {
    tab: DashboardTab;
    onConfirm: (name: string) => void;
};

const DuplicateTabModal: FC<DuplicateTabModalProps> = ({
    opened,
    onClose,
    tab,
    onConfirm,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const formSchema = z.object({
        name: z
            .string()
            .trim()
            .min(1, { message: shuziBiTranslate("lightdash:ui_tab_name_is_required_07b736af") })
            .max(255, { message: shuziBiTranslate("lightdash:ui_tab_name_must_be_at_most_255_characters_6e59e216") }),
    });

    const form = useForm<{ name: string }>({
        initialValues: { name: `Copy of ${tab.name}` },
        validate: zodResolver(formSchema),
        validateInputOnChange: true,
        validateInputOnBlur: true,
    });

    const handleConfirm = form.onSubmit(({ name }) => {
        onConfirm(name.trim());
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
            title={shuziBiTranslate("lightdash:ui_duplicate_tab_ad89ee8a")}
            icon={IconCopy}
            size="sm"
            actions={
                <Button
                    type="submit"
                    form="duplicate-tab-form"
                    disabled={!form.isValid()}
                > <ShuziBiText i18nKey="lightdash:ui_create_duplicate_2310966b" /> </Button>
            }
        >
            <form id="duplicate-tab-form" onSubmit={handleConfirm}>
                <TextInput
                    label={shuziBiTranslate("lightdash:ui_tab_name_6215454b")}
                    required
                    placeholder={shuziBiTranslate("lightdash:template_d399ebbe4d95", {v0: String(tab.name)})}
                    data-autofocus
                    {...form.getInputProps('name')}
                />
            </form>
        </MantineModal>
    );
};

export default DuplicateTabModal;
