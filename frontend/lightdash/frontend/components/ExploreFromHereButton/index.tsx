// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import { Button, Menu } from '@mantine/core';
import { IconTelescope } from '@tabler/icons-react';
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';
import {
    selectSavedChart,
    useExplorerSelector,
} from '../../features/explorer/store';
import { getExploreFromHereUrl } from '../../features/mergeQuery/utils/getExploreFromHereUrl';
import useDashboardStorage from '../../hooks/dashboard/useDashboardStorage';
import { useContentAuthoringEnabled } from '../../hooks/useContentAuthoringEnabled';
import { useExploreFromHere } from '@/lightdash/adapter/explore-from-here'; // SHUZI-PATCH
import useApp from '../../providers/App/useApp';
import MantineIcon from '../common/MantineIcon';

const ExploreFromHereButton = ({
    asMenuItem = false,
}: {
    asMenuItem?: boolean;
}) => {

    const authoringEnabled = useContentAuthoringEnabled();
    const savedChart = useExplorerSelector(selectSavedChart);
    const exploreFromHereUrl = useMemo(
        () => (savedChart ? getExploreFromHereUrl(savedChart) : undefined),
        [savedChart],
    );

    const { user } = useApp();
    const exploreFromHere = useExploreFromHere(); // SHUZI-PATCH
    const { clearDashboardStorage } = useDashboardStorage();

    const handleCreateShareUrl = useCallback(() => {
        if (!exploreFromHereUrl) return;


        clearDashboardStorage();

        // SHUZI-PATCH
        exploreFromHere(exploreFromHereUrl.pathname, `?` + exploreFromHereUrl.search);
    }, [clearDashboardStorage, exploreFromHereUrl, exploreFromHere]);

    const cannotManageExplore = user.data?.ability.cannot(
        'manage',
        subject('Explore', {
            organizationUuid: user.data?.organizationUuid,
            projectUuid: savedChart?.projectUuid,
        }),
    );
    if (!authoringEnabled || cannotManageExplore) return null;
    if (!exploreFromHereUrl) return null;

    const actionProps = {
        leftSection: <MantineIcon icon={IconTelescope} />,
        onClick: () => void handleCreateShareUrl(),
    };

    return asMenuItem ? (
        <Menu.Item {...actionProps}><ShuziBiText i18nKey="lightdash:native_tileMenu_exploreFromHere" /></Menu.Item>
    ) : (
        <Button size="xs" {...actionProps}> <ShuziBiText i18nKey="lightdash:native_tileMenu_exploreFromHere" /> </Button>
    );
};

export default ExploreFromHereButton;
