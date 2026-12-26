// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Text } from '@mantine/core';
import MantineModal from '../../../components/common/MantineModal';
import { useDeleteVirtualView } from '../../virtualView/hooks/useVirtualView';

export const DeleteVirtualViewModal = ({
    opened,
    onClose,
    virtualViewName,
    projectUuid,
}: {
    opened: boolean;
    onClose: () => void;
    virtualViewName: string;
    projectUuid: string;
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { mutate, isLoading } = useDeleteVirtualView(projectUuid);
    const handleConfirm = () => {
        mutate({ projectUuid, name: virtualViewName });
        onClose();
    };

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_delete_virtual_view_f8befc65")}
            variant="delete"
            resourceType="virtual view"
            resourceLabel={virtualViewName}
            onConfirm={handleConfirm}
            confirmLoading={isLoading}
        >
            <Text fz="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_this_action_cannot_be_undone_and_charts_based_on_this_virtual_view_will_break_89801840" /> </Text>
        </MantineModal>
    );
};
