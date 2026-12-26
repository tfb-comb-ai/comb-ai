// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    hasDataAppVizSchemaChanges,
    type DataAppVizSchemaChanges,
} from '@lightdash/common';
import { Stack, Text } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { type FC } from 'react';
import VizSchemaChangesList from '../../../features/chartTypes/components/VizSchemaChangesList';
import Callout from '../../common/Callout';
import MantineModal from '../../common/MantineModal';

type Props = {
    typeName: string;

    changes: DataAppVizSchemaChanges;
    onClose: () => void;
    onUpgrade: () => void;
};




const DataAppVizUpgradeModal: FC<Props> = ({
    typeName,
    changes,
    onClose,
    onUpgrade,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const removesSomething =
        changes.fields.removed.length > 0 ||
        changes.configOptions.removed.length > 0;

    return (
        <MantineModal
            opened
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_upgrade_chart_type_b6d90d38")}
            subtitle={typeName}
            icon={IconSparkles}
            size="md"
            confirmLabel="Upgrade"
            onConfirm={onUpgrade}
        >
            <Stack gap="md">
                <Text fz="sm"> <ShuziBiText i18nKey="lightdash:ui_only_this_chart_moves_to_the_latest_version_nothing_is_saved_until_you_save_the_chart_eb4984d2" /> </Text>
                {removesSomething && (
                    <Callout variant="warning"> <ShuziBiText i18nKey="lightdash:ui_removed_fields_lose_their_mapping_and_removed_options_lose_their_values_0363b2de" /> </Callout>
                )}
                {hasDataAppVizSchemaChanges(changes) ? (
                    <VizSchemaChangesList changes={changes} />
                ) : (
                    <Text fz="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_same_fields_and_options_only_the_rendering_changed_d1dc3ddb" /> </Text>
                )}
            </Stack>
        </MantineModal>
    );
};

export default DataAppVizUpgradeModal;
