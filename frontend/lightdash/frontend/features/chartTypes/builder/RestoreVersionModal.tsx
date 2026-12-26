// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Stack, Text } from '@mantine/core';
import { IconRestore } from '@tabler/icons-react';
import { type FC } from 'react';
import Callout from '../../../components/common/Callout';
import MantineModal from '../../../components/common/MantineModal';
import { useRestoreAppVersion } from '../../apps/hooks/useRestoreAppVersion';

type Props = {
    projectUuid: string;
    appUuid: string;
    version: number;
    onClose: () => void;
};

const RestoreVersionModal: FC<Props> = ({
    projectUuid,
    appUuid,
    version,
    onClose,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const {
        mutate: restoreVersion,
        isLoading: isRestoring,
        error: restoreError,
    } = useRestoreAppVersion();

    return (
        <MantineModal
            opened
            onClose={() => {
                if (isRestoring) return;
                onClose();
            }}
            title={shuziBiTranslate("lightdash:template_bd33e6a0f1ab", {v0: String(version)})}
            icon={IconRestore}
            confirmLabel="Restore version"
            cancelDisabled={isRestoring}
            confirmLoading={isRestoring}
            onConfirm={() =>
                restoreVersion(
                    { projectUuid, appUuid, version },
                    { onSuccess: onClose },
                )
            }
        >
            <Stack gap="sm">
                <Text fz="sm"> <ShuziBiText i18nKey="lightdash:ui_restoring_creates_a_new_version_saved_charts_will_keep_their_current_version_48874993" /> </Text>
                {restoreError && (
                    <Callout variant="danger">
                        {restoreError.error?.message ??
                            'Failed to restore version.'}
                    </Callout>
                )}
            </Stack>
        </MantineModal>
    );
};

export default RestoreVersionModal;
