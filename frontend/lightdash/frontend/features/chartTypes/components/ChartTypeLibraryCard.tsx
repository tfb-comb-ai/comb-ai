// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    assertUnreachable,
    type RegistryChartTypeListItem,
} from '@lightdash/common';
import { Badge, Box, Group, Paper, Stack, Text } from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../../../components/common/MantineIcon';
import { PolymorphicPaperButton } from '../../../components/common/PolymorphicPaperButton';
import { useAppColorScheme } from '../../../providers/ColorSchemeContext';
import { registryThumbnailPath } from '../utils/registryAssetUrl';
import classes from './ChartTypeLibraryCard.module.css';
import ChartTypeReleaseStageBadge from './ChartTypeReleaseStageBadge';
import OfficialChartTypeBadge from './OfficialChartTypeBadge';
import RegistryAssetImage from './RegistryAssetImage';

const StateBadge: FC<{ item: RegistryChartTypeListItem }> = ({ item }) => {
    switch (item.state) {
        case 'not_installed':
            return null;
        case 'installed':
            return (
                <Badge size="xs" variant="light" color="green"> <ShuziBiText i18nKey="lightdash:ui_installed_v_89694465" />{item.installedRegistryVersion}
                </Badge>
            );
        case 'update_available':
            return (
                <Badge size="xs" variant="light" color="orange"> <ShuziBiText i18nKey="lightdash:ui_update_available_14e7b468" /> </Badge>
            );
        case 'incompatible':
            return (
                <Badge size="xs" variant="light" color="gray"> <ShuziBiText i18nKey="lightdash:ui_requires_newer_lightdash_ccd58706" /> </Badge>
            );
        default:
            return assertUnreachable(
                item.state,
                `Unknown registry chart type state: ${item.state}`,
            );
    }
};

type Props = {
    item: RegistryChartTypeListItem;
    onClick: () => void;
};

const ChartTypeLibraryCard: FC<Props> = ({ item, onClick }) => {
    const { colorScheme } = useAppColorScheme();
    const thumbnail = registryThumbnailPath(item, colorScheme);
    const placeholder = (
        <Paper variant="dotted" h="100%" radius={0}>
            <Stack align="center" justify="center" gap="xs" h="100%">
                <MantineIcon icon={IconPhoto} size="xl" color="ldGray.5" />
            </Stack>
        </Paper>
    );
    return (
        <PolymorphicPaperButton
            component="button"
            type="button"
            withBorder
            radius="md"
            shadow="subtle"
            className={classes.card}
            onClick={onClick}
        >
            <Box className={classes.preview}>
                {thumbnail ? (
                    <RegistryAssetImage
                        path={thumbnail}
                        alt={item.name}
                        className={classes.previewImage}
                        fallback={placeholder}
                    />
                ) : (
                    placeholder
                )}
            </Box>
            <Stack gap="xs" p="sm">
                <Group gap="xs" wrap="nowrap" justify="space-between">
                    <Text fz={13} fw={600} truncate="end">
                        {item.name}
                    </Text>
                    <Group gap={4} wrap="nowrap" flex="0 0 auto">
                        <ChartTypeReleaseStageBadge stage={item.releaseStage} />
                        <OfficialChartTypeBadge />
                    </Group>
                </Group>
                <Text fz="xs" c="dimmed" lh={1.35} lineClamp={2}>
                    {item.description || 'No description'}
                </Text>
                <StateBadge item={item} />
            </Stack>
        </PolymorphicPaperButton>
    );
};

export default ChartTypeLibraryCard;
