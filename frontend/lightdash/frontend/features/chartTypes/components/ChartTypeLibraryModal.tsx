// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Anchor } from '@mantine/core';
import { IconPuzzle } from '@tabler/icons-react';
import { type FC } from 'react';
import { Link } from 'react-router';
import MantineModal from '../../../components/common/MantineModal';
import ChartTypeLibrarySection from './ChartTypeLibrarySection';

type Props = {
    projectUuid: string;
    onClose: () => void;

    onInstalled?: (appUuid: string) => void;
};






const ChartTypeLibraryModal: FC<Props> = ({
    projectUuid,
    onClose,
    onInstalled,
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <MantineModal
        opened
        onClose={onClose}
        title={shuziBiTranslate("lightdash:ui_find_new_chart_types_b48255a8")}
        icon={IconPuzzle}


        size={1100}
        subtitle={
            <Anchor
                component={Link}
                to={`/projects/${projectUuid}/chart-types?tab=chart-library`}
                fz="xs"
            > <ShuziBiText i18nKey="lightdash:ui_open_the_full_library_page_b66839e4" /> </Anchor>
        }
        bodyScrollAreaMaxHeight="calc(100vh - 200px)"
    >
        <ChartTypeLibrarySection
            projectUuid={projectUuid}
            withHeader={false}
            onInstalled={onInstalled}
        />
    </MantineModal>
); };

export default ChartTypeLibraryModal;
