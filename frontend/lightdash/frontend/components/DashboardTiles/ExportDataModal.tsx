// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Button, Group } from '@mantine/core';
import { IconTableExport } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineModal from '../common/MantineModal';
import ExportResults, { type ExportResultsProps } from '../ExportResults';

interface ExportDataModalProps extends ExportResultsProps {
    isOpen: boolean;
    onClose: () => void;
}

const ExportDataModal: FC<ExportDataModalProps> = ({
    isOpen,
    onClose,
    ...exportResultsProps
}) => {
const shuziBiLocale = shuziBiUseLocale();

    if (!isOpen) return null;

    return (
        <MantineModal
            opened
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_export_data_d66e927f")}
            icon={IconTableExport}
            size="md"
            cancelLabel={false}
        >
            <ExportResults
                {...exportResultsProps}
                renderDialogActions={({ onExport, isExporting }) => (
                    <Group justify="flex-end" gap="xs">
                        <Button variant="default" onClick={onClose}> <ShuziBiText i18nKey="lightdash:native_filters_actions_cancel" /> </Button>

                        <Button
                            loading={isExporting}
                            onClick={async () => {
                                await onExport();
                            }}
                            data-testid="chart-export-results-button"
                        > <ShuziBiText i18nKey="lightdash:ui_download_816ce026" /> </Button>
                    </Group>
                )}
            />
        </MantineModal>
    );
};

export default ExportDataModal;
