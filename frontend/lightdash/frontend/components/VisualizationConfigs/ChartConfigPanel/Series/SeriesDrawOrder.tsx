// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { ActionIcon, Badge, Button, Group, Text, Tooltip } from '@mantine/core';
import {
    IconArrowsUpDown,
    IconStack2,
    IconStackFront,
} from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../../../common/MantineIcon';
import styles from './seriesDrawOrder.module.css';

export type SeriesDrawOrderControl = {
    isFront: boolean;
    onBringToFront: () => void;
};

type SeriesDrawOrderBarProps = {
    canReorder: boolean;
    onReverse: () => void;
};

export const SeriesDrawOrderBar: FC<SeriesDrawOrderBarProps> = ({
    canReorder,
    onReverse,
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Group className={styles.orderBar} px="xs" py="two" wrap="nowrap">
        <MantineIcon icon={IconStack2} color="dimmed" />
        <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_draw_order_aba70bcc" />{' '}
            <Text span inherit fw={600}> <ShuziBiText i18nKey="lightdash:ui_back_cdfc6e09" /> </Text>
            {' → '}
            <Text span inherit fw={600}> <ShuziBiText i18nKey="lightdash:ui_front_3f3a4df2" /> </Text>
        </Text>
        {canReorder && (
            <Tooltip
                label={shuziBiTranslate("lightdash:ui_flip_the_order_of_every_series_836c30e1")}
                position="top"
                openDelay={300}
            >
                <Button
                    ml="auto"
                    variant="subtle"
                    color="gray"
                    size="compact-xs"
                    leftSection={<MantineIcon icon={IconArrowsUpDown} />}
                    onClick={onReverse}
                > <ShuziBiText i18nKey="lightdash:ui_reverse_65caa88b" /> </Button>
            </Tooltip>
        )}
    </Group>
); };

type SeriesDepthControlProps = {
    control: SeriesDrawOrderControl;
};


export const SeriesDepthControl: FC<SeriesDepthControlProps> = ({
    control,
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Group className={styles.depthSlot} justify="flex-end" wrap="nowrap">
        {control.isFront ? (
            <Badge size="xs"><ShuziBiText i18nKey="lightdash:ui_front_3f3a4df2" /></Badge>
        ) : (
            <Tooltip label={shuziBiTranslate("lightdash:ui_bring_to_front_c7c6c6e2")} position="top" openDelay={300}>
                <ActionIcon
                    className={styles.frontAction}
                    size="sm"
                    aria-label={shuziBiTranslate("lightdash:ui_bring_to_front_c7c6c6e2")}
                    onClick={control.onBringToFront}
                >
                    <MantineIcon icon={IconStackFront} />
                </ActionIcon>
            </Tooltip>
        )}
    </Group>
); };
