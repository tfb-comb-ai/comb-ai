// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Code, List, Text } from '@mantine/core';
import { IconRefreshDot } from '@tabler/icons-react';
import { type FC } from 'react';
import { useRefreshPreAggregateByDefinitionName } from '../../../hooks/usePreAggregateRefresh';
import MantineModal from '../MantineModal';

type DashboardPreAggRefreshModalProps = {
    opened: boolean;
    onClose: () => void;
    projectUuid: string;
    preAggregateNames: string[];
};

const DashboardPreAggRefreshModal: FC<DashboardPreAggRefreshModalProps> = ({
    opened,
    onClose,
    projectUuid,
    preAggregateNames,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { mutateAsync: refreshByName, isLoading } =
        useRefreshPreAggregateByDefinitionName(projectUuid);

    const handleConfirm = async () => {
        await Promise.all(preAggregateNames.map((name) => refreshByName(name)));
        onClose();
    };

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_rebuild_pre_aggregates_2ccbd670")}
            icon={IconRefreshDot}
            size="lg"
            onConfirm={handleConfirm}
            confirmLabel="Rebuild"
            confirmLoading={isLoading}
        >
            <Text fz="sm"> <ShuziBiText i18nKey="lightdash:ui_this_will_rebuild_0063d927" /> {preAggregateNames.length} <ShuziBiText i18nKey="lightdash:ui_pre_aggregate_b7a1ca26" /> {preAggregateNames.length === 1 ? '' : 's'} <ShuziBiText i18nKey="lightdash:ui_used_by_this_dashboard_4ffd2893" /> </Text>
            <List fz="sm" spacing={4}>
                {preAggregateNames.map((name) => (
                    <List.Item key={name}>
                        <Code>{name}</Code>
                    </List.Item>
                ))}
            </List>
        </MantineModal>
    );
};

export default DashboardPreAggRefreshModal;
