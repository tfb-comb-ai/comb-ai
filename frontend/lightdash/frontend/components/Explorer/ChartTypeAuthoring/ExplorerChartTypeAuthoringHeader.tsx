// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { getAppDisplayName } from '@lightdash/common';
import {
    ActionIcon,
    Box,
    Button,
    Group,
    Text,
    Title,
    Tooltip,
    VisuallyHidden,
} from '@mantine/core';
import {
    IconChevronLeft,
    IconHistory,
    IconInfoCircle,
    IconPencil,
    IconSparkles,
    IconX,
} from '@tabler/icons-react';
import { useEffect, useRef, useState, type FC, type ReactNode } from 'react';
import AppUpdateModal from '../../../components/common/modal/AppUpdateModal';
import AppUpgradeModal from '../../../features/apps/components/AppUpgradeModal';
import { type SdkUpgradeOffer } from '../../../features/apps/hooks/useSdkUpgradeStatus';
import { type ChartTypeAppMeta } from '../../../features/chartTypes/builder/appMeta';
import { getChartTypeIcon } from '../../../features/chartTypes/utils/chartTypeIcons';
import MantineIcon from '../../common/MantineIcon';
import { authoringStatusLabel, type AuthoringStatus } from './authoringStatus';
import classes from './ExplorerChartTypeAuthoringHeader.module.css';

type Props = {
    projectUuid: string;
    titleId: string;

    app: ChartTypeAppMeta | null;
    status: AuthoringStatus | null;
    upgrade: (SdkUpgradeOffer & { disabled: boolean }) | null;
    hasHistory: boolean;
    isHistoryOpen: boolean;

    warning: ReactNode;
    onToggleHistory: () => void;
    onUpgradeStarted: () => void;
    onDetailsSaved: () => void;
    onDone: () => void;
};

const ExplorerChartTypeAuthoringHeader: FC<Props> = ({
    projectUuid,
    titleId,
    app,
    status,
    upgrade,
    hasHistory,
    isHistoryOpen,
    warning,
    onToggleHistory,
    onUpgradeStarted,
    onDetailsSaved,
    onDone,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [isEditingDetails, setIsEditingDetails] = useState(false);
    const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
    const upgradeAvailable =
        upgrade?.status === 'stale' || upgrade?.status === 'legacy';
    const title = app
        ? getAppDisplayName(app.name, app.appUuid)
        : 'New chart type';


    const titleRef = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        titleRef.current?.focus();
    }, []);

    return (
        <Group className={classes.header} gap="sm" wrap="nowrap">
            <Button
                className={classes.exit}
                size="xs"
                variant="default"
                leftSection={<MantineIcon icon={IconChevronLeft} size={15} />}
                onClick={onDone}
            > <ShuziBiText i18nKey="lightdash:ui_back_to_chart_72aeb47f" /> </Button>
            <Text className={classes.studioLabel} fz="sm" fw={600} c="ldGray.8"> <ShuziBiText i18nKey="lightdash:ui_chart_studio_2dad55da" /> </Text>
            <Box className={classes.divider} />
            <Box className={classes.nameCluster}>
                {app && (
                    <MantineIcon
                        icon={getChartTypeIcon(app.icon)}
                        color="dimmed"
                    />
                )}
                <Title
                    ref={titleRef}
                    id={titleId}
                    order={2}
                    className={classes.title}
                    fz="sm"
                    title={title}
                    tabIndex={-1}
                >
                    {title}
                </Title>
                {app && app.description && (
                    <Tooltip w={280} label={app.description} position="bottom">
                        <ActionIcon
                            size="sm"
                            aria-label={shuziBiTranslate("lightdash:ui_chart_type_description_2b268177")}
                        >
                            <MantineIcon icon={IconInfoCircle} />
                        </ActionIcon>
                    </Tooltip>
                )}
                {app && (
                    <Tooltip label={shuziBiTranslate("lightdash:ui_edit_details_a599e8f4")} position="bottom">
                        <ActionIcon
                            size="sm"
                            aria-label={shuziBiTranslate("lightdash:ui_edit_chart_type_details_39cb5c8d")}
                            onClick={() => setIsEditingDetails(true)}
                        >
                            <MantineIcon icon={IconPencil} />
                        </ActionIcon>
                    </Tooltip>
                )}
            </Box>
            <VisuallyHidden role="status">
                {status ? authoringStatusLabel(status) : ''}
            </VisuallyHidden>
            <Group className={classes.actions} gap="xs" wrap="nowrap">
                {warning}
                {upgradeAvailable && (
                    <Button
                        size="compact-sm"
                        variant="light"
                        leftSection={<MantineIcon icon={IconSparkles} />}
                        disabled={upgrade.disabled}
                        onClick={() => setIsUpgradeModalOpen(true)}
                    > <ShuziBiText i18nKey="lightdash:ui_upgrade_available_af67b29d" /> </Button>
                )}
                {hasHistory && (
                    <Button
                        size="xs"
                        variant={isHistoryOpen ? 'light' : 'default'}
                        color="gray"
                        leftSection={
                            <MantineIcon icon={IconHistory} size={15} />
                        }
                        aria-pressed={isHistoryOpen}
                        onClick={onToggleHistory}
                    > <ShuziBiText i18nKey="lightdash:ui_history_e80749d7" /> </Button>
                )}
                <Tooltip label={shuziBiTranslate("lightdash:ui_close_chart_studio_9c1f3e7c")} position="bottom">
                    <ActionIcon
                        size="sm"
                        aria-label={shuziBiTranslate("lightdash:ui_close_chart_studio_9c1f3e7c")}
                        onClick={onDone}
                    >
                        <MantineIcon icon={IconX} />
                    </ActionIcon>
                </Tooltip>
            </Group>
            {app && isEditingDetails && (
                <AppUpdateModal
                    opened
                    onClose={() => setIsEditingDetails(false)}
                    onConfirm={() => {
                        setIsEditingDetails(false);
                        onDetailsSaved();
                    }}
                    projectUuid={projectUuid}
                    uuid={app.appUuid}
                    initialName={title}
                    initialDescription={app.description}
                    resourceLabel="Chart Type"
                    icon={IconPencil}
                    iconPicker={{ initialIcon: app.icon }}
                />
            )}
            {app && upgrade && isUpgradeModalOpen && (
                <AppUpgradeModal
                    opened
                    onClose={() => setIsUpgradeModalOpen(false)}
                    projectUuid={projectUuid}
                    appUuid={app.appUuid}
                    offer={upgrade}
                    resource="chartType"
                    onStarted={onUpgradeStarted}
                />
            )}
        </Group>
    );
};

export default ExplorerChartTypeAuthoringHeader;
