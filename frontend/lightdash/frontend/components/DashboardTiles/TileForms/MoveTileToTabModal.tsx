// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type Dashboard, type DashboardTab } from '@lightdash/common';
import { Button, Select, Text, type ModalProps } from '@mantine/core';
import { IconArrowAutofitContent } from '@tabler/icons-react';
import { useCallback, useState, type FC } from 'react';
import MantineModal from '../../common/MantineModal';

type Tile = Dashboard['tiles'][number];
type Props = Pick<ModalProps, 'opened' | 'onClose' | 'className'> & {
    tile: Tile;
    tabs?: DashboardTab[];
    onConfirm: (tile: Tile) => void;
};

const MoveTileToTabModal: FC<Props> = ({
    opened,
    onClose,
    tabs,
    tile,
    onConfirm,
    className,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [selectedTabId, setSelectedTabId] = useState<string | null>(null);

    const handleConfirm = useCallback(() => {
        if (selectedTabId) {
            onConfirm({
                ...tile,
                x: 0,
                y: 0,
                tabUuid: selectedTabId,
            });
        }
    }, [onConfirm, selectedTabId, tile]);

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_move_tile_to_another_tab_78545485")}
            icon={IconArrowAutofitContent}
            actions={
                <Button onClick={handleConfirm} disabled={!selectedTabId}> <ShuziBiText i18nKey="lightdash:ui_move_4f0c9846" /> </Button>
            }
            modalRootProps={{ className }}
        >
            {tabs && tabs.length ? (
                <Select
                    label={shuziBiTranslate("lightdash:ui_select_tab_to_move_this_tile_to_719f1ae0")}
                    value={selectedTabId}
                    placeholder={shuziBiTranslate("lightdash:ui_pick_a_tab_f2e5086d")}
                    data={tabs
                        .filter((tab) => tab.uuid !== tile.tabUuid)
                        .map((tab) => ({
                            value: tab.uuid,
                            label: tab.name,
                        }))}
                    onChange={(value) => setSelectedTabId(value)}
                />
            ) : (
                <Text><ShuziBiText i18nKey="lightdash:ui_no_tabs_available_6537f2e7" /></Text>
            )}
        </MantineModal>
    );
};

export default MoveTileToTabModal;
