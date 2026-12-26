// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { ChartSourceType, ContentType } from '@lightdash/common';
import { Button, type ModalProps } from '@mantine/core';
import { IconFolders } from '@tabler/icons-react';
import { type FC } from 'react';
import { useContentAction } from '../../../hooks/useContent';
import Callout from '../Callout';
import MantineModal from '../MantineModal';

interface Props extends ModalProps {
    uuid: string;
    name: string;
    spaceUuid: string;
    spaceName: string;
    projectUuid: string | undefined;
    onConfirm: () => void;
}

const MoveChartThatBelongsToDashboardModal: FC<Props> = ({
    opened,
    onClose,
    uuid,
    name,
    spaceUuid,
    spaceName,
    onConfirm,
    projectUuid,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { mutate: contentAction } = useContentAction(projectUuid, {
        onSuccess: async () => {
            onConfirm();
            onClose();
        },
    });

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:template_441ae3b59f17", {v0: String(name)})}
            icon={IconFolders}
            size="lg"
            actions={
                <Button
                    onClick={() => {
                        contentAction({
                            action: {
                                type: 'move',
                                targetSpaceUuid: spaceUuid,
                            },
                            item: {
                                uuid,
                                contentType: ContentType.CHART,
                                source: ChartSourceType.DBT_EXPLORE,
                            },
                        });
                    }}
                > <ShuziBiText i18nKey="lightdash:ui_move_4f0c9846" /> </Button>
            }
            description={shuziBiTranslate("lightdash:template_ac336313b9af", {v0: String(name), v1: String(spaceName)})}
        >
            <Callout variant="warning" title={shuziBiTranslate("lightdash:ui_this_change_cannot_be_undone_a703b886")}> <ShuziBiText i18nKey="lightdash:ui_this_chart_was_created_from_within_the_dashboard_moving_the_chart_to_the_space_will_make_it_available_in_chart_lists_across_the_app_844d30b7" /> </Callout>
        </MantineModal>
    );
};

export default MoveChartThatBelongsToDashboardModal;
