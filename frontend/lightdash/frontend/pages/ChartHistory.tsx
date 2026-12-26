// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Box, Flex } from '@mantine/core';
import { useNavigate, useParams } from 'react-router';
import ChartHistoryPanel from '../components/ChartHistory/ChartHistoryPanel';
import { DocumentTitle } from '../components/common/DocumentTitle';
import ErrorState from '../components/common/ErrorState';
import PageBreadcrumbs from '../components/common/PageBreadcrumbs';
import SuboptimalState from '../components/common/SuboptimalState/SuboptimalState';
import { useProjectUrlIdentifier } from '../hooks/useProjectRoute';
import { useProjectUuid } from '../hooks/useProjectUuid';
import { useSavedQuery } from '../hooks/useSavedQuery';

const ChartHistory = () => {
const shuziBiLocale = shuziBiUseLocale();

    const navigate = useNavigate();
    const projectUuid = useProjectUuid();
    const projectUrlIdentifier = useProjectUrlIdentifier();
    const { savedQueryUuid: chartIdentifier } = useParams<{
        savedQueryUuid: string;
    }>();
    const chartQuery = useSavedQuery({
        uuidOrSlug: chartIdentifier,
        projectUuid,
    });
    const chartSlug = chartQuery.data?.slug ?? chartIdentifier;

    if (chartQuery.isInitialLoading || !projectUuid) {
        return (
            <Box mt="md">
                <SuboptimalState title={shuziBiTranslate("lightdash:native_filters_autocomplete_loading")} loading />
            </Box>
        );
    }
    if (chartQuery.error || !chartQuery.data) {
        return <ErrorState error={chartQuery.error?.error} />;
    }

    return (
        <>
            <DocumentTitle title={shuziBiTranslate("lightdash:ui_chart_version_history_75a54e9c")} />
            <ChartHistoryPanel
                chart={chartQuery.data}
                projectUuid={projectUuid}
                hasUnsavedEdits={false}
                withContainerHeight={false}
                withSidebarFooter
                sidebarHeader={
                    <Flex gap="xs">
                        <PageBreadcrumbs
                            items={[
                                {
                                    title: shuziBiTranslate("lightdash:ui_chart_2497052e"),
                                    to: `/projects/${projectUrlIdentifier}/saved/${chartSlug}/view`,
                                },
                                { title: shuziBiTranslate("lightdash:ui_version_history_26c628bd"), active: true },
                            ]}
                        />
                    </Flex>
                }
                onRestored={() => {
                    void navigate(
                        `/projects/${projectUrlIdentifier}/saved/${chartSlug}/view`,
                    );
                }}
            />
        </>
    );
};

export default ChartHistory;
