// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import { formatTimestamp, TimeFrames } from '@lightdash/common';
import {
    ActionIcon,
    Badge,
    Button,
    Flex,
    Menu,
    NavLink,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import {
    IconDots,
    IconHistory,
    IconLayoutDashboard,
} from '@tabler/icons-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import Callout from '../components/common/Callout';
import { EmptyState } from '../components/common/EmptyState';
import ErrorState from '../components/common/ErrorState';
import MantineIcon from '../components/common/MantineIcon';
import MantineModal from '../components/common/MantineModal';
import Page from '../components/common/Page/Page';
import PageBreadcrumbs from '../components/common/PageBreadcrumbs';
import SuboptimalState from '../components/common/SuboptimalState/SuboptimalState';
import {
    useDashboardHistory,
    useDashboardQuery,
    useDashboardVersionRollbackMutation,
} from '../hooks/dashboard/useDashboard';
import { useContentAuthoringEnabled } from '../hooks/useContentAuthoringEnabled';
import { useProjectUrlIdentifier } from '../hooks/useProjectRoute';
import { useProjectUuid } from '../hooks/useProjectUuid';
import { Can } from '../providers/Ability';
import NoTableIcon from '../svgs/emptystate-no-table.svg.react';
import DashboardVersionComparison from './DashboardVersionComparison';

const DashboardHistory = () => {
const shuziBiLocale = shuziBiUseLocale();

    const authoringEnabled = useContentAuthoringEnabled();
    const navigate = useNavigate();
    const projectUuid = useProjectUuid();
    const projectUrlIdentifier = useProjectUrlIdentifier();
    const { dashboardUuid: routeDashboardIdentifier } = useParams<{
        dashboardUuid: string;
    }>();
    const [isRollbackModalOpen, setIsRollbackModalOpen] = useState(false);
    const [selectedVersionUuid, setSelectedVersionUuid] = useState<string>();

    const dashboardQuery = useDashboardQuery({
        uuidOrSlug: routeDashboardIdentifier,
        projectUuid,
    });
    const dashboardUuid = dashboardQuery.data?.uuid;
    const dashboardIdentifier =
        dashboardQuery.data?.slug ?? routeDashboardIdentifier;
    const historyQuery = useDashboardHistory(dashboardUuid);

    const rollbackMutation = useDashboardVersionRollbackMutation(dashboardUuid);

    if (historyQuery.isInitialLoading || dashboardQuery.isInitialLoading) {
        return (
            <div style={{ marginTop: '20px' }}>
                <SuboptimalState title={shuziBiTranslate("lightdash:native_filters_autocomplete_loading")} loading />
            </div>
        );
    }
    if (historyQuery.error || dashboardQuery.error) {
        return (
            <ErrorState
                error={historyQuery.error?.error || dashboardQuery.error?.error}
            />
        );
    }

    const history = historyQuery.data?.history ?? [];

    return (
        <Page
            title={shuziBiTranslate("lightdash:ui_dashboard_version_history_839659c2")}
            sidebarTitle="Versions"
            withSidebarFooter
            withFullHeight
            withPaddedContent
            sidebar={
                <Stack
                    gap="xl"
                    mah="100%"
                    style={{ overflowY: 'hidden', flex: 1 }}
                >
                    <Flex gap="xs">
                        <PageBreadcrumbs
                            items={[
                                {
                                    title: shuziBiTranslate("lightdash:ui_dashboard_de657d5b"),
                                    to: `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}`,
                                },
                                { title: shuziBiTranslate("lightdash:ui_version_history_26c628bd"), active: true },
                            ]}
                        />
                    </Flex>
                    <Stack gap="xs" style={{ flexGrow: 1, overflowY: 'auto' }}>
                        {history.map((version, index) => (
                            <NavLink
                                key={version.versionUuid}
                                active={
                                    version.versionUuid === selectedVersionUuid
                                }
                                leftSection={
                                    <MantineIcon icon={IconLayoutDashboard} />
                                }
                                label={formatTimestamp(
                                    version.createdAt,
                                    TimeFrames.SECOND,
                                )}
                                description={
                                    version.createdBy
                                        ? shuziBiTranslate("lightdash:template_97e9f1046c36", {v0: String(version.createdBy.firstName), v1: String(version.createdBy.lastName)})
                                        : shuziBiTranslate("lightdash:ui_updated_by_unknown_39a52db4")
                                }
                                rightSection={
                                    <>
                                        {index === 0 && (
                                            <Tooltip label={shuziBiTranslate("lightdash:ui_this_is_the_current_version_0867eb11")}>
                                                <Badge size="xs" color="green"> <ShuziBiText i18nKey="lightdash:ui_current_dcf3340b" /> </Badge>
                                            </Tooltip>
                                        )}
                                        {index !== 0 &&
                                            version.versionUuid ===
                                                selectedVersionUuid && (
                                                <Can
                                                    I="manage"
                                                    this={subject('Dashboard', {
                                                        ...dashboardQuery.data,
                                                    })}
                                                >
                                                    <Menu
                                                        position="bottom-start"
                                                        withArrow
                                                        arrowPosition="center"
                                                        offset={-4}
                                                        closeOnItemClick
                                                        closeOnClickOutside
                                                    >
                                                        <Menu.Target>
                                                            <ActionIcon
                                                                display={
                                                                    authoringEnabled
                                                                        ? undefined
                                                                        : 'none'
                                                                }
                                                            >
                                                                <IconDots
                                                                    size={16}
                                                                />
                                                            </ActionIcon>
                                                        </Menu.Target>

                                                        <Menu.Dropdown
                                                            maw={320}
                                                        >
                                                            <Menu.Item
                                                                component="button"
                                                                role="menuitem"
                                                                leftSection={
                                                                    <IconHistory
                                                                        size={
                                                                            18
                                                                        }
                                                                    />
                                                                }
                                                                onClick={() => {
                                                                    setIsRollbackModalOpen(
                                                                        true,
                                                                    );
                                                                }}
                                                            > <ShuziBiText i18nKey="lightdash:ui_restore_this_version_218109a4" /> </Menu.Item>
                                                        </Menu.Dropdown>
                                                    </Menu>
                                                </Can>
                                            )}
                                    </>
                                }
                                onClick={() =>
                                    setSelectedVersionUuid(version.versionUuid)
                                }
                            />
                        ))}
                    </Stack>
                </Stack>
            }
        >
            {selectedVersionUuid ? (
                <DashboardVersionComparison
                    dashboard={dashboardQuery.data}
                    dashboardUuid={dashboardUuid}
                    projectUuid={projectUuid}
                    versionUuid={selectedVersionUuid}
                />
            ) : (
                <EmptyState
                    maw={500}
                    icon={<NoTableIcon />}
                    title={shuziBiTranslate("lightdash:ui_select_a_version_to_compare_aeda6c32")}
                />
            )}

            <MantineModal
                opened={isRollbackModalOpen}
                onClose={() => setIsRollbackModalOpen(false)}
                title={shuziBiTranslate("lightdash:ui_restore_dashboard_version_fde75966")}
                icon={IconHistory}
                cancelDisabled={rollbackMutation.isLoading}
                actions={
                    <Button
                        loading={rollbackMutation.isLoading}
                        onClick={() => {
                            if (selectedVersionUuid) {
                                rollbackMutation.mutate(selectedVersionUuid, {
                                    onSuccess: () => {
                                        setIsRollbackModalOpen(false);
                                        void navigate(
                                            `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}`,
                                        );
                                    },
                                });
                            }
                        }}
                        color="red"
                    > <ShuziBiText i18nKey="lightdash:ui_restore_486a1663" /> </Button>
                }
            >
                <Stack gap="md">
                    <Text> <ShuziBiText i18nKey="lightdash:ui_by_restoring_to_this_dashboard_version_a_new_version_will_be_generated_and_saved_94a49d9a" /> </Text>
                    <Callout variant="info">
                        <Text size="sm"> <ShuziBiText i18nKey="lightdash:ui_charts_created_within_this_dashboard_will_also_be_restored_to_their_version_at_t_ca984b1a" /> </Text>
                    </Callout>
                </Stack>
            </MantineModal>
        </Page>
    );
};

export default DashboardHistory;
