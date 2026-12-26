// @ts-nocheck

// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import { DbtProjectType, JobStatusType, ProjectType } from '@lightdash/common';
import {
    Anchor,
    Badge,
    Box,
    Button,
    Group,
    Menu,
    Popover,
    Stack,
    Text,
    Tooltip,
    type ButtonProps,
} from '@mantine/core';
import { IconChevronDown, IconRefresh } from '@tabler/icons-react';
import { useEffect, useState, type FC } from 'react';
import { useContentAsCodeSettings } from '../../features/contentAsCode/hooks/useContentAsCodeSettings';
import { useProject } from '../../hooks/useProject';
import { useProjectUuid } from '../../hooks/useProjectUuid';
import { useRefreshServer } from '../../hooks/useRefreshServer';
import { useAbilityContext } from '../../providers/Ability/useAbilityContext';
import useActiveJob from '../../providers/ActiveJob/useActiveJob';
import useTracking from '../../providers/Tracking/useTracking';
import { EventName } from '../../types/Events';
import MantineIcon from '../common/MantineIcon';
import { useIsGitProject } from '../Explorer/WriteBackModal/hooks';
import classes from './RefreshDbtButton.module.css';

type RefreshMode = 'dbt' | 'dbt-and-content';


const refreshModeStorageKey = (projectUuid: string) =>
    `lightdash-refresh-dbt-mode:${projectUuid}`;

const MODE_COPY: Record<
    RefreshMode,
    { label: string; description: string; busy: string; tooltip: string }
> = {
    dbt: {
        get label() { return shuziBiTranslate("lightdash:ui_refresh_dbt_afa2249d"); },
        get description() { return shuziBiTranslate("lightdash:ui_recompile_explores_from_your_dbt_project_a48b515b"); },
        busy: 'Refreshing dbt',
        tooltip:
            "If you've updated your YAML files, you can sync your changes to Lightdash by clicking this button.",
    },
    'dbt-and-content': {
        get label() { return shuziBiTranslate("lightdash:ui_refresh_dbt_and_sync_content_15a96854"); },
        get description() { return shuziBiTranslate("lightdash:ui_then_pull_charts_and_dashboards_as_code_from_the_repo_361eac73"); },
        busy: 'Refreshing dbt and content',
        tooltip:
            'Recompiles your dbt project, then applies charts and dashboards as code from the repo.',
    },
};

const NATIVE_MODE_COPY: typeof MODE_COPY = {
    dbt: {
        ...MODE_COPY.dbt,
        get label() { return shuziBiTranslate("lightdash:ui_refresh_models_02641e7c"); },
        get description() { return shuziBiTranslate("lightdash:ui_recompile_explores_from_your_native_lightdash_yaml_9bf68b62"); },
        busy: 'Refreshing models',
    },
    'dbt-and-content': {
        ...MODE_COPY['dbt-and-content'],
        get label() { return shuziBiTranslate("lightdash:ui_refresh_models_and_sync_content_01a6786b"); },
        busy: 'Refreshing models and content',
        tooltip:
            'Recompiles your native Lightdash models, then applies charts and dashboards as code from the repo.',
    },
};

const loadStoredMode = (projectUuid: string): RefreshMode => {
    try {
        return localStorage.getItem(refreshModeStorageKey(projectUuid)) ===
            'dbt-and-content'
            ? 'dbt-and-content'
            : 'dbt';
    } catch {
        return 'dbt';
    }
};

const storeMode = (projectUuid: string, mode: RefreshMode) => {
    try {
        localStorage.setItem(refreshModeStorageKey(projectUuid), mode);
    } catch {

    }
};

const RefreshDbtButton: FC<{

    allowContentSync?: boolean;
    onClick?: () => void;
    buttonStyles?: ButtonProps['style'];
    leftIcon?: React.ReactNode;
    defaultTextOverride?: React.ReactNode;
    refreshingTextOverride?: React.ReactNode;
}> = ({
    allowContentSync = true,
    onClick,
    buttonStyles,
    leftIcon,
    defaultTextOverride,
    refreshingTextOverride,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const { data } = useProject(projectUuid);
    const { activeJob } = useActiveJob();
    const { mutate: refreshDbtServer } = useRefreshServer();
    const [isLoading, setIsLoading] = useState(false);
    const ability = useAbilityContext();
    const isGitProject = useIsGitProject(projectUuid ?? '');
    const { data: contentAsCodeSettings } =
        useContentAsCodeSettings(projectUuid);
    const [mode, setMode] = useState<RefreshMode>(() =>
        loadStoredMode(projectUuid ?? ''),
    );

    const { track } = useTracking();

    useEffect(() => {
        if (activeJob) {
            if (
                [JobStatusType.STARTED, JobStatusType.RUNNING].includes(
                    activeJob.jobStatus,
                )
            ) {
                setIsLoading(true);
            }

            if (
                [JobStatusType.DONE, JobStatusType.ERROR].includes(
                    activeJob.jobStatus,
                )
            ) {
                setIsLoading(false);
            }
        }
    }, [activeJob, activeJob?.jobStatus]);

    if (
        ability?.cannot('manage', 'Job') ||
        ability?.cannot('manage', 'CompileProject')
    )
        return null;

    if (
        data?.dbtConnection?.type === DbtProjectType.NONE ||
        data?.dbtConnection?.type === DbtProjectType.MANIFEST
    ) {
        if (data?.dbtConnection.hideRefreshButton) {
            return null;
        }
        return (
            <Popover withArrow width={300}>
                <Popover.Target>
                    <Box className={classes.popoverTarget}>
                        <Button
                            size="xs"
                            variant="outline"
                            leftSection={<MantineIcon icon={IconRefresh} />}
                            disabled
                        > <ShuziBiText i18nKey="lightdash:ui_refresh_project_0f3ae773" /> </Button>
                    </Box>
                </Popover.Target>
                <Popover.Dropdown>
                    <Text> <ShuziBiText i18nKey="lightdash:ui_this_project_is_deployed_using_the_cli_b8ec98b5" /> <br /> <ShuziBiText i18nKey="lightdash:ui_to_keep_your_lightdash_project_in_sync_with_your_source_files_f6ba439c" /> <br /> <ShuziBiText i18nKey="lightdash:ui_you_need_to_either_26ec8912" />{' '}
                        <Anchor
                            href={
                                'https://docs.lightdash.com/get-started/setup-lightdash/connect-project#2-import-a-dbt-project'
                            }
                            target="_blank"
                            rel="noreferrer"
                        > <ShuziBiText i18nKey="lightdash:ui_change_your_connection_type_21e1f743" /> </Anchor> <ShuziBiText i18nKey="lightdash:ui_setup_a_5570588d" />{' '}
                        <Anchor
                            href={
                                "/docs"
                            }
                            target="_blank"
                            rel="noreferrer"
                        > <ShuziBiText i18nKey="lightdash:ui_github_action_a8aed43c" /> </Anchor>
                        <br /> <ShuziBiText i18nKey="lightdash:ui_or_run_ad4c5f51" />{' '}
                        <Anchor
                            href={
                                "/docs"
                            }
                            target="_blank"
                            rel="noreferrer"
                        > <ShuziBiText i18nKey="lightdash:ui_lightdash_deploy_2474bfe8" /> </Anchor> <ShuziBiText i18nKey="lightdash:ui_from_your_command_line_b3208e1e" /> </Text>
                </Popover.Dropdown>
            </Popover>
        );
    }

    const canSyncContent =
        allowContentSync &&
        isGitProject &&
        contentAsCodeSettings?.syncEnabled === true &&
        ability.can(
            'manage',
            subject('ContentAsCode', {
                organizationUuid: data?.organizationUuid,
                projectUuid,
            }),
        );
    const activeMode: RefreshMode = canSyncContent ? mode : 'dbt';

    const handleRefresh = () => {
        setIsLoading(true);
        refreshDbtServer(
            { syncContent: activeMode === 'dbt-and-content' },
            { onError: () => setIsLoading(false) },
        );
        onClick?.();
        track({
            name: EventName.REFRESH_DBT_CONNECTION_BUTTON_CLICKED,
        });
    };

    const selectMode = (nextMode: RefreshMode) => {
        setMode(nextMode);
        if (projectUuid) storeMode(projectUuid, nextMode);
    };

    const modeCopy =
        data?.dbtConnection.type === DbtProjectType.GITHUB &&
        data.dbtConnection.semanticLayer === 'lightdash'
            ? NATIVE_MODE_COPY
            : MODE_COPY;
    const busy = isLoading;
    const busyLabel = modeCopy[activeMode].busy;

    const refreshButton = (
        <Tooltip w={320} position="bottom" label={modeCopy[activeMode].tooltip}>
            <Button
                size="xs"
                variant="default"
                leftSection={leftIcon ?? <MantineIcon icon={IconRefresh} />}
                loading={busy}
                onClick={handleRefresh}
                style={canSyncContent ? undefined : buttonStyles}
            >
                {!busy
                    ? (defaultTextOverride ?? modeCopy[activeMode].label)
                    : (refreshingTextOverride ?? busyLabel)}
            </Button>
        </Tooltip>
    );

    return (
        <Group gap="xs">
            {canSyncContent ? (
                <Button.Group>
                    {refreshButton}
                    <Menu
                        position="bottom-end"
                        withArrow
                        offset={2}
                        arrowOffset={10}
                    >
                        <Menu.Target>
                            <Button
                                size="xs"
                                p={4}
                                variant="default"
                                disabled={busy}
                                aria-label={shuziBiTranslate("lightdash:ui_change_refresh_mode_764e2603")}
                            >
                                <MantineIcon icon={IconChevronDown} size="sm" />
                            </Button>
                        </Menu.Target>
                        <Menu.Dropdown>
                            {(['dbt', 'dbt-and-content'] as const).map(
                                (option) => (
                                    <Menu.Item
                                        key={option}
                                        onClick={() => selectMode(option)}
                                    >
                                        <Stack gap="two">
                                            <Text
                                                fz="xs"
                                                fw={600}
                                                c={
                                                    activeMode === option
                                                        ? 'blue'
                                                        : undefined
                                                }
                                            >
                                                {modeCopy[option].label}
                                            </Text>
                                            <Text fz="xs" c="dimmed">
                                                {modeCopy[option].description}
                                            </Text>
                                        </Stack>
                                    </Menu.Item>
                                ),
                            )}
                        </Menu.Dropdown>
                    </Menu>
                </Button.Group>
            ) : (
                refreshButton
            )}
            {data?.type === ProjectType.PREVIEW && (
                <Tooltip
                    label={shuziBiTranslate("lightdash:template_ae2d98da97b5")}
                >
                    <Badge color="yellow" size="lg"> <ShuziBiText i18nKey="lightdash:ui_developer_preview_8cc8785d" /> </Badge>
                </Tooltip>
            )}
        </Group>
    );
};

export default RefreshDbtButton;
