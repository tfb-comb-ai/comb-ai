// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type DashboardTile } from '@lightdash/common';
import { useClipboard } from '@mantine/hooks';
import { useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { scrollToDashboardTile } from '../../components/common/Dashboard/scrollToDashboardTile';
import useDashboardContext from '../../providers/Dashboard/useDashboardContext';
import useToaster from '../toaster/useToaster';
import { useOptionalProjectRoute } from '../useProjectRoute';

const HIGHLIGHT_TILE_SEARCH_PARAM = 'highlightTile';


const WAIT_FOR_TILE_TIMEOUT_MS = 10_000;






export const getTileLinkUrl = ({
    origin,
    projectUrlIdentifier,
    dashboardSlug,
    tileUuid,
    tileTabUuid,
    search,
}: {
    origin: string;
    projectUrlIdentifier: string;
    dashboardSlug: string;
    tileUuid: string;
    tileTabUuid: string | null;
    search: string;
}) => {
    const searchParams = new URLSearchParams(search);
    searchParams.set(HIGHLIGHT_TILE_SEARCH_PARAM, tileUuid);

    const tabPath = tileTabUuid ? `/tabs/${tileTabUuid}` : '';
    return `${origin}/projects/${projectUrlIdentifier}/dashboards/${dashboardSlug}/view${tabPath}?${searchParams.toString()}`;
};





export const useCopyTileLink = (tile: DashboardTile) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectRoute = useOptionalProjectRoute();
    const dashboardSlug = useDashboardContext((c) => c.dashboard?.slug);
    const clipboard = useClipboard({ timeout: 500 });
    const { showToastSuccess } = useToaster();

    const projectUrlIdentifier = projectRoute?.projectUrlIdentifier;
    const tileTabUuid = tile.tabUuid ?? null;

    return useMemo(() => {
        if (!projectUrlIdentifier || !dashboardSlug) return null;
        return () => {
            clipboard.copy(
                getTileLinkUrl({
                    origin: window.location.origin,
                    projectUrlIdentifier,
                    dashboardSlug,
                    tileUuid: tile.uuid,
                    tileTabUuid,
                    search: window.location.search,
                }),
            );
            showToastSuccess({ title: shuziBiTranslate("lightdash:ui_link_to_tile_copied_to_clipboard_c1ae97f2") });
        };
    }, [
        projectUrlIdentifier,
        dashboardSlug,
        clipboard,
        showToastSuccess,
        tile.uuid,
        tileTabUuid,
    , shuziBiLocale]);
};





export const useHighlightedTile = ({ enabled }: { enabled: boolean }) => {
    const navigate = useNavigate();
    const { search, pathname } = useLocation();
    const hasHighlightedRef = useRef(false);

    const highlightTileUuid = useMemo(
        () => new URLSearchParams(search).get(HIGHLIGHT_TILE_SEARCH_PARAM),
        [search],
    );

    useEffect(() => {
        if (!enabled || !highlightTileUuid || hasHighlightedRef.current) return;

        const startedAt = Date.now();
        let frame: number;

        const highlightTile = () => {
            if (!scrollToDashboardTile(highlightTileUuid)) {
                if (Date.now() - startedAt < WAIT_FOR_TILE_TIMEOUT_MS) {
                    frame = requestAnimationFrame(highlightTile);
                }
                return;
            }

            hasHighlightedRef.current = true;
            const searchParams = new URLSearchParams(search);
            searchParams.delete(HIGHLIGHT_TILE_SEARCH_PARAM);
            void navigate(
                { pathname, search: searchParams.toString() },
                { replace: true },
            );
        };

        frame = requestAnimationFrame(highlightTile);
        return () => cancelAnimationFrame(frame);
    }, [enabled, highlightTileUuid, navigate, pathname, search]);

    return { highlightTileUuid };
};
