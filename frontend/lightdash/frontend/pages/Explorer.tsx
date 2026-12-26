// @ts-nocheck
import { useExplorePageOpening } from "@/lightdash/adapter/explore-page-opening"; // SHUZI-PATCH
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import { useHotkeys } from '@mantine/hooks';
import { memo, useCallback, useState } from 'react';
import { Provider } from 'react-redux';
import { useNavigate, useParams } from 'react-router';
import Page from '../components/common/Page/Page';
import Explorer from '../components/Explorer';
import { useChartGalleryRightSidebar } from '../components/Explorer/ChartGallery/useChartGalleryRightSidebar';
import ExploreSideBar from '../components/Explorer/ExploreSideBar/index';
import ForbiddenPanel from '../components/ForbiddenPanel';
import {
    buildInitialExplorerState,
    createExplorerStore,
    explorerActions,
    selectTableName,
    useExplorerDispatch,
    useExplorerSelector,
} from '../features/explorer/store';
import { MergeProvider } from '../features/mergeQuery/context/MergeContext';
import { useMergeSafe } from '../features/mergeQuery/context/useMerge';
import { useExplore } from '../hooks/useExplore';
import { useExplorerQueryEffects } from '../hooks/useExplorerQueryEffects';
import {
    useExplorerRoute,
    useExplorerUrlState,
} from '../hooks/useExplorerRoute';
import { useProjectUuid } from '../hooks/useProjectUuid';
import useApp from '../providers/App/useApp';
import { defaultState } from '../providers/Explorer/defaultState';

const ExplorerContent = memo(() => {
    const handleOpenExplore = useExplorePageOpening(); // SHUZI-PATCH

const shuziBiLocale = shuziBiUseLocale();


    useExplorerRoute();


    useExplorerQueryEffects();

    const dispatch = useExplorerDispatch();
    const rightSidebarProps = useChartGalleryRightSidebar({ enabled: true });
    const navigate = useNavigate();
    const merge = useMergeSafe();


    const tableId = useExplorerSelector(selectTableName);
    const { data } = useExplore(tableId);

    const handleClearQuery = useCallback(() => {
        merge?.additionalSources.forEach((source) =>
            merge.removeSource(source.id),
        );
        dispatch(
            explorerActions.clearQuery({
                defaultState,
                tableName: tableId,
            }),
        );

        void navigate({ search: '' }, { replace: true });
    }, [merge, dispatch, tableId, navigate]);

    useHotkeys([['mod + alt + k', handleClearQuery]]);

    return (
        <Page
            title={data ? data?.label : shuziBiTranslate("lightdash:ui_tables_83eb0717")}
            sidebar={<ExploreSideBar onExploreClick={handleOpenExplore} />}
            sidebarTitle="Tables and fields"
            {...rightSidebarProps}
            withFullHeight
            withPaddedContent
        >
            <Explorer />
        </Page>
    );
});

const ExplorerWithMerge = memo(() => (
    <MergeProvider>
        <ExplorerContent />
    </MergeProvider>
));

const ExplorerWithUrlParams = memo(() => {
    const { health } = useApp();


    const explorerUrlState = useExplorerUrlState();




    const [store] = useState(() => {
        const initialState = buildInitialExplorerState({
            initialState: explorerUrlState,
            isEditMode: true,
            defaultLimit: health.data?.query.defaultLimit,
        });

        return createExplorerStore({ explorer: initialState });
    });

    return (
        <Provider store={store}>
            <ExplorerWithMerge />
        </Provider>
    );
});

const ExplorerPage = memo(() => {
    const { tableId } = useParams<{
        tableId?: string;
    }>();
    const projectUuid = useProjectUuid();

    const { user } = useApp();

    const cannotViewProject = user.data?.ability?.cannot(
        'view',
        subject('Project', {
            organizationUuid: user.data?.organizationUuid,
            projectUuid,
        }),
    );
    const cannotManageExplore = user.data?.ability?.cannot(
        'view', // SHUZI-PATCH
        subject('Explore', {
            organizationUuid: user.data?.organizationUuid,
            projectUuid,
        }),
    );

    if (cannotViewProject || cannotManageExplore) {
        return <ForbiddenPanel />;
    }


    return (
        <ExplorerWithUrlParams
            key={`explorer-${projectUuid}-${tableId || 'none'}`}
        />
    );
});

export default ExplorerPage;
