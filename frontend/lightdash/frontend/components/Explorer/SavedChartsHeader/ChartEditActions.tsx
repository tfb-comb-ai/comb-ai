// @ts-nocheck
import { Button } from '@mantine/core';
import { type FC, type ReactNode } from 'react';
import SaveChartButton, {
    type VerificationSavePrompt,
} from '../SaveChartButton';

type Props = {

    disabled?: boolean;
    verificationSavePrompt?: VerificationSavePrompt;
    onSaveModalOpenChange?: (isOpen: boolean) => void;
    cancelLabel: string;
    cancelDisabled: boolean;
    onCancel: () => void;

    trailing?: ReactNode;

    children?: ReactNode;
};





const ChartEditActions: FC<Props> = ({
    disabled,
    verificationSavePrompt,
    onSaveModalOpenChange,
    cancelLabel,
    cancelDisabled,
    onCancel,
    trailing,
    children,
}) => (
    <>
        <SaveChartButton
            disabled={disabled}
            onSaveModalOpenChange={onSaveModalOpenChange}
            verificationSavePrompt={verificationSavePrompt}
        />
        <Button
            variant="default"
            size="xs"
            disabled={cancelDisabled}
            onClick={onCancel}
        >
            {cancelLabel}
        </Button>
        {trailing}
        {children}
    </>
);

export default ChartEditActions;
