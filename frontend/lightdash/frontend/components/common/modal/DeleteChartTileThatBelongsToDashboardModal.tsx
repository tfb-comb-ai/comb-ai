// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type ModalProps } from '@mantine/core';
import { type FC } from 'react';
import Callout from '../Callout';
import MantineModal from '../MantineModal';

interface Props extends ModalProps {
    name: string;
    onConfirm: () => void;
    className?: string;
}

const DeleteChartTileThatBelongsToDashboardModal: FC<Props> = ({
    opened,
    onClose,
    name,
    onConfirm,
    className,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_delete_chart_615074a6")}
            variant="delete"
            resourceType="chart"
            resourceLabel={name}
            modalRootProps={{ className }}
            onConfirm={onConfirm}
        >
            <Callout variant="warning" title={shuziBiTranslate("lightdash:ui_this_change_cannot_be_undone_a703b886")}> <ShuziBiText i18nKey="lightdash:ui_this_chart_was_created_from_within_the_dashboard_so_removing_the_tile_will_also_result_in_the_permanent_deletion_of_the_chart_eaef6da2" /> </Callout>
        </MantineModal>
    );
};

export default DeleteChartTileThatBelongsToDashboardModal;
