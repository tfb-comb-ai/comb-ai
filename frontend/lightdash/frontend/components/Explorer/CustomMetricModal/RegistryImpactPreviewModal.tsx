// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { type DashboardCustomMetricAffectedChart } from '@lightdash/common';
import { Button, Group, List, Stack, Text } from '@mantine/core';
import { IconChartBar, IconShare2 } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../../common/MantineIcon';
import MantineModal from '../../common/MantineModal';

type Props = {
    opened: boolean;
    variant?: 'update' | 'delete';
    metricLabel: string;
    affectedCharts: DashboardCustomMetricAffectedChart[];
    isSaving: boolean;
    onBack: () => void;
    onConfirm: () => void;
};





const RegistryImpactPreviewModal: FC<Props> = ({
    opened,
    variant = 'update',
    metricLabel,
    affectedCharts,
    isSaving,
    onBack,
    onConfirm,
}) => (
    <MantineModal
        opened={opened}
        onClose={onBack}
        title={
            variant === 'delete'
                ? 'Remove metric from this dashboard'
                : 'Update metric in this dashboard'
        }
        icon={IconShare2}
        cancelLabel={false}
        actions={
            <Group gap="xs">
                <Button variant="default" onClick={onBack} disabled={isSaving}> <ShuziBiText i18nKey="lightdash:ui_back_cdfc6e09" /> </Button>
                <Button
                    color={variant === 'delete' ? 'red' : undefined}
                    onClick={onConfirm}
                    loading={isSaving}
                >
                    {variant === 'delete'
                        ? 'Remove metric'
                        : affectedCharts.length > 0
                          ? `Update metric and ${affectedCharts.length} chart${
                                affectedCharts.length === 1 ? '' : 's'
                            }`
                          : 'Update metric'}
                </Button>
            </Group>
        }
    >
        <Stack gap="sm">
            <Text size="sm">
                <Text span fw={600}>
                    {metricLabel}
                </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_is_shared_with_every_chart_in_this_dashboard_8580a3b7" /> </Text>
            {affectedCharts.length > 0 ? (
                <>
                    <Text size="sm">
                        {variant === 'delete'
                            ? 'These charts use it and keep their own copy:'
                            : 'These charts use it and will be updated:'}
                    </Text>
                    <List spacing="xs" size="sm" center>
                        {affectedCharts.map((chart) => (
                            <List.Item
                                key={chart.uuid}
                                icon={
                                    <MantineIcon
                                        icon={IconChartBar}
                                        color="dimmed"
                                    />
                                }
                            >
                                {chart.name}
                            </List.Item>
                        ))}
                    </List>
                </>
            ) : (
                <Text size="sm" c="dimmed">
                    {variant === 'delete'
                        ? 'No saved charts use it — only the shared definition is removed.'
                        : 'No saved charts use it yet — only the shared definition changes.'}
                </Text>
            )}
            <Text size="xs" c="dimmed">
                {variant === 'delete'
                    ? 'It will no longer be offered when building charts in this dashboard.'
                    : 'Charts outside this dashboard are not affected.'}
            </Text>
        </Stack>
    </MantineModal>
);

export default RegistryImpactPreviewModal;
