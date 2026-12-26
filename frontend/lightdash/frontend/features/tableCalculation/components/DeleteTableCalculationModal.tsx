// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type TableCalculation } from '@lightdash/common';
import { type ModalProps } from '@mantine/core';
import { useCallback, type FC } from 'react';
import MantineModal from '../../../components/common/MantineModal';
import {
    explorerActions,
    useExplorerDispatch,
} from '../../../features/explorer/store';
import useTracking from '../../../providers/Tracking/useTracking';
import { EventName } from '../../../types/Events';

type Props = Pick<ModalProps, 'onClose'> & {
    tableCalculation: TableCalculation;
};

export const DeleteTableCalculationModal: FC<Props> = ({
    tableCalculation,
    onClose,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const dispatch = useExplorerDispatch();
    const { track } = useTracking();

    const handleConfirm = useCallback(() => {
        dispatch(explorerActions.deleteTableCalculation(tableCalculation.name));
        track({
            name: EventName.CONFIRM_DELETE_TABLE_CALCULATION_BUTTON_CLICKED,
        });
        onClose();
    }, [dispatch, tableCalculation.name, track, onClose]);

    return (
        <MantineModal
            opened
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_delete_table_calculation_42bacc22")}
            variant="delete"
            resourceType="table calculation"
            onConfirm={handleConfirm}
        />
    );
};
