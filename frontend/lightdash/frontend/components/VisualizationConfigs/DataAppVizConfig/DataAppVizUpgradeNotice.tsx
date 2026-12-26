// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { type DataAppVizSchemaChanges } from '@lightdash/common';
import { Button, Group, Text } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useState, type FC } from 'react';
import MantineIcon from '../../common/MantineIcon';
import DataAppVizUpgradeModal from './DataAppVizUpgradeModal';

type Props = {
    typeName: string;
    changes: DataAppVizSchemaChanges;
    onUpgrade: () => void;
};





const DataAppVizUpgradeNotice: FC<Props> = ({
    typeName,
    changes,
    onUpgrade,
}) => {
    const [isReviewing, setIsReviewing] = useState(false);

    return (
        <>
            <Group justify="space-between" gap="xs" wrap="nowrap">
                <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_newer_version_available_e24c70c7" /> </Text>
                <Button
                    size="compact-xs"
                    variant="light"
                    color="blue"
                    flex="0 0 auto"
                    leftSection={<MantineIcon icon={IconSparkles} size={14} />}
                    onClick={() => setIsReviewing(true)}
                > <ShuziBiText i18nKey="lightdash:ui_review_upgrade_949c3b09" /> </Button>
            </Group>
            {isReviewing && (
                <DataAppVizUpgradeModal
                    typeName={typeName}
                    changes={changes}
                    onClose={() => setIsReviewing(false)}
                    onUpgrade={() => {
                        onUpgrade();
                        setIsReviewing(false);
                    }}
                />
            )}
        </>
    );
};

export default DataAppVizUpgradeNotice;
