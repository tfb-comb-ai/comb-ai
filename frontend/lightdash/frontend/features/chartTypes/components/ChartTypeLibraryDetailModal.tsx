// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import {
    assertUnreachable,
    type RegistryChartTypeListItem,
} from '@lightdash/common';
import { Box, Button, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';
import { useState, type FC, type ReactNode } from 'react';
import Callout from '../../../components/common/Callout';
import MantineIcon from '../../../components/common/MantineIcon';
import MantineModal from '../../../components/common/MantineModal';
import { useTimeAgo } from '../../../hooks/useTimeAgo';
import { Can } from '../../../providers/Ability';
import useApp from '../../../providers/App/useApp';
import { useAppColorScheme } from '../../../providers/ColorSchemeContext';
import useTracking from '../../../providers/Tracking/useTracking';
import { EventName } from '../../../types/Events';
import { useInstallRegistryChartType } from '../hooks/useInstallRegistryChartType';
import { registryThumbnailPath } from '../utils/registryAssetUrl';
import classes from './ChartTypeLibraryDetailModal.module.css';
import ChartTypeReleaseStageBadge from './ChartTypeReleaseStageBadge';
import DataAppVizFieldsList from './DataAppVizFieldsList';
import RegistryAssetImage from './RegistryAssetImage';

type Props = {
    projectUuid: string;
    item: RegistryChartTypeListItem;
    onClose: () => void;

    onInstalled?: (appUuid: string) => void;
};

const ChartTypeLibraryDetailModal: FC<Props> = ({
    projectUuid,
    item,
    onClose,
    onInstalled,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { user } = useApp();
    const publishedAgo = useTimeAgo(item.publishedAt);
    const installMutation = useInstallRegistryChartType();
    const { track } = useTracking();
    const { colorScheme } = useAppColorScheme();
    const thumbnail = registryThumbnailPath(item, colorScheme);


    const screenshots =
        colorScheme === 'dark' &&
        item.thumbnailDark &&
        item.screenshots.length > 0
            ? [item.thumbnailDark, ...item.screenshots.slice(1)]
            : item.screenshots;



    const [failedPaths, setFailedPaths] = useState<Set<string>>(new Set());
    const visibleScreenshots = screenshots.filter(
        (path) => !failedPaths.has(path),
    );
    const markFailed = (path: string) =>
        setFailedPaths((prev) => new Set(prev).add(path));
    const placeholderContent = (
        <Stack align="center" justify="center" gap="xs" h="100%">
            <MantineIcon icon={IconPhoto} size="xl" color="ldGray.5" />
        </Stack>
    );

    const handleInstall = () => {
        track({
            name: EventName.CHART_TYPE_LIBRARY_INSTALL_CLICKED,
            properties: {
                projectUuid,
                chartSlug: item.slug,
                action: 'install',
            },
        });
        installMutation.mutate(
            { projectUuid, chartSlug: item.slug },
            {
                onSuccess: (result) => {
                    onInstalled?.(result.appUuid);
                    onClose();
                },
            },
        );
    };




    const canInstallGate = (button: ReactNode) => (
        <Can
            I="create"
            this={subject('DataApp', {
                organizationUuid: user.data?.organizationUuid,
                projectUuid,
            })}
        >
            {button}
        </Can>
    );

    const footerProps = (() => {
        switch (item.state) {
            case 'not_installed':
                return {
                    actions: canInstallGate(
                        <Button
                            loading={installMutation.isLoading}
                            onClick={handleInstall}
                        > <ShuziBiText i18nKey="lightdash:ui_install_e07784e5" /> </Button>,
                    ),
                };
            case 'installed':
            case 'update_available':



                return {
                    actions: (
                        <Button variant="default" onClick={onClose}> <ShuziBiText i18nKey="lightdash:ui_close_d2c0aec0" /> </Button>
                    ),
                    cancelLabel: false as const,
                };
            case 'incompatible':
                return {
                    actions: (
                        <Group gap="sm" wrap="nowrap">
                            <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_requires_lightdash_v_58824249" />{item.minLightdashVersion}{' '} <ShuziBiText i18nKey="lightdash:ui_or_later_3a93ec1e" /> </Text>
                            <Button disabled><ShuziBiText i18nKey="lightdash:ui_install_e07784e5" /></Button>
                        </Group>
                    ),
                };
            default:
                return assertUnreachable(
                    item.state,
                    `Unknown registry chart type state: ${item.state}`,
                );
        }
    })();

    return (
        <MantineModal
            opened
            onClose={onClose}
            title={item.name}
            subtitle={`v${item.version}`}
            bodyScrollAreaMaxHeight="calc(100vh - 200px)"
            {...footerProps}
        >
            <Stack gap="md">
                {visibleScreenshots.length > 0 ? (
                    <Stack gap="sm">
                        {visibleScreenshots.map((path) => (
                            <RegistryAssetImage
                                key={path}
                                path={path}
                                alt={item.name}
                                className={classes.screenshot}
                                fallback={null}
                                onLoadError={() => markFailed(path)}
                            />
                        ))}
                    </Stack>
                ) : screenshots.length === 0 && thumbnail ? (
                    <Box className={classes.preview}>
                        <RegistryAssetImage
                            path={thumbnail}
                            alt={item.name}
                            className={classes.previewImage}
                            fallback={placeholderContent}
                        />
                    </Box>
                ) : (
                    <Box className={classes.preview}>{placeholderContent}</Box>
                )}

                <Text fz="sm" c="ldGray.7" lh={1.55}>
                    {item.description || 'No description'}
                </Text>

                {item.state === 'update_available' && (
                    <Callout
                        variant="warning"
                        title={shuziBiTranslate("lightdash:ui_existing_charts_keep_their_pinned_version_dc311c9d")}
                    > <ShuziBiText i18nKey="lightdash:ui_charts_pinned_to_an_earlier_version_keep_rendering_it_until_each_chart_is_upgraded_charts_without_a_pinned_version_switch_to_v_698cae47" />{item.version} <ShuziBiText i18nKey="lightdash:ui_right_away_fd387bb6" /> {item.changelog && (
                            <Text fz="sm" mt="xs">
                                {item.changelog}
                            </Text>
                        )}
                    </Callout>
                )}

                <DataAppVizFieldsList fields={item.vizSchema.fields} />

                <SimpleGrid cols={2} className={classes.metaPanel}>
                    <Box>
                        <Text fz={12} fw={600} c="ldGray.6"> <ShuziBiText i18nKey="lightdash:ui_version_70a1ea5f" /> </Text>
                        <Group gap="xs" wrap="nowrap">
                            <Text fz="sm" fw={500} c="ldGray.8"> <ShuziBiText i18nKey="lightdash:ui_v_6b643b84" />{item.version}
                            </Text>
                            <ChartTypeReleaseStageBadge
                                stage={item.releaseStage}
                            />
                        </Group>
                    </Box>
                    <Box>
                        <Text fz={12} fw={600} c="ldGray.6"> <ShuziBiText i18nKey="lightdash:ui_published_eacde2b4" /> </Text>
                        <Text fz="sm" fw={500} c="ldGray.8">
                            {publishedAgo}
                        </Text>
                    </Box>
                </SimpleGrid>

                {item.changelog && item.state !== 'update_available' && (
                    <Box>
                        <Text fz={12} fw={600} c="ldGray.6" mb={4}> <ShuziBiText i18nKey="lightdash:ui_changelog_4ab3a4a2" /> </Text>
                        <Text fz="sm" c="ldGray.7">
                            {item.changelog}
                        </Text>
                    </Box>
                )}
            </Stack>
        </MantineModal>
    );
};

export default ChartTypeLibraryDetailModal;
