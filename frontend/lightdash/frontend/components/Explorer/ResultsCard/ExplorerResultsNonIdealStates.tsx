// @ts-nocheck

// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type ApiErrorDetail,
    type QueryHistoryStatus,
} from '@lightdash/common';
import { Anchor, Text } from '@mantine/core';
import { IconTableOff } from '@tabler/icons-react';
import { Fragment, type FC } from 'react';
import { TrackSection } from '../../../providers/Tracking/TrackingProvider';
import NoTableIcon from '../../../svgs/emptystate-no-table.svg.react';
import { LD_FIELD_COLORS } from '../../../theme';
import { SectionName } from '../../../types/Events';
import { EmptyState } from '../../common/EmptyState';
import EmptyStateLoader from '../../common/EmptyStateLoader';
import MantineIcon from '../../common/MantineIcon';
import DocumentationHelpButton from '../../DocumentationHelpButton';
import { RefreshButton } from '../../RefreshButton';
import classes from './ExplorerResultsNonIdealStates.module.css';
import { getQueryLoadingStateCopy } from './queryLoadingState';

const ExploreDocumentationUrl =
    "/docs?p=explore/data-analysis";

export const EmptyStateNoColumns = () => {
    return (
        <EmptyState
            title={
                <> <ShuziBiText i18nKey="lightdash:ui_pick_a_metric_select_its_dimensions_59f5064b" />{' '}
                    <DocumentationHelpButton
                        href={ExploreDocumentationUrl}
                        pos="relative"
                        top={2}
                        iconProps={{ size: 'lg' }}
                    />
                </>
            }
            description={
                <> <ShuziBiText i18nKey="lightdash:ui_what_s_your_data_question_select_the_4a13cfa5" />{' '}
                    <Text span c={LD_FIELD_COLORS.metric.color}> <ShuziBiText i18nKey="lightdash:ui_metric_87d62ee3" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_you_want_to_calculate_and_the_d3378c10" />{' '}
                    <Text span c={LD_FIELD_COLORS.dimension.color}> <ShuziBiText i18nKey="lightdash:ui_dimension_s_ce8a918e" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_you_want_to_split_it_by_03f37c99" /> </>
            }
        >
            <Text className={classes.animatedTextRoot} c="dimmed">
                <Text span> <ShuziBiText i18nKey="lightdash:ui_eg_how_many_6330195d" />{' '}
                    <Text span c={LD_FIELD_COLORS.metric.color}> <ShuziBiText i18nKey="lightdash:ui_total_signups_aa99b1b2" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_per_0d313eb0" />{' '}
                    <Text span c={LD_FIELD_COLORS.dimension.color}> <ShuziBiText i18nKey="lightdash:native_filters_unitsOfTime_days_singular" /> </Text>
                    ?
                </Text>

                <Text span> <ShuziBiText i18nKey="lightdash:ui_eg_what_is_the_d36621ae" />{' '}
                    <Text span c={LD_FIELD_COLORS.metric.color}> <ShuziBiText i18nKey="lightdash:ui_total_order_count_efc6a516" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_by_3fcbd242" />{' '}
                    <Text span c={LD_FIELD_COLORS.dimension.color}> <ShuziBiText i18nKey="lightdash:ui_location_5e9e89cb" /> </Text>
                    ?
                </Text>

                <Text span> <ShuziBiText i18nKey="lightdash:ui_eg_how_many_6330195d" />{' '}
                    <Text span c={LD_FIELD_COLORS.metric.color}> <ShuziBiText i18nKey="lightdash:ui_new_followers_b1d526dd" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_every_a3682b47" />{' '}
                    <Text span c={LD_FIELD_COLORS.dimension.color}> <ShuziBiText i18nKey="lightdash:native_filters_unitsOfTime_weeks_singular" /> </Text>
                    ?
                </Text>

                <Text span> <ShuziBiText i18nKey="lightdash:ui_eg_what_is_the_d36621ae" />{' '}
                    <Text span c={LD_FIELD_COLORS.metric.color}> <ShuziBiText i18nKey="lightdash:ui_total_order_count_efc6a516" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_split_by_e283f2ba" />{' '}
                    <Text span c={LD_FIELD_COLORS.dimension.color}> <ShuziBiText i18nKey="lightdash:ui_status_7b00651c" /> </Text>
                    ?
                </Text>
            </Text>
        </EmptyState>
    );
};

export const EmptyStateNoTableData: FC<{ description: React.ReactNode }> = ({
    description,
}) => (
    <TrackSection name={SectionName.EMPTY_RESULTS_TABLE}>
        <EmptyState
            maw={500}
            description={
                <>
                    {description}{' '}
                    <DocumentationHelpButton
                        href={ExploreDocumentationUrl}
                        pos="relative"
                        top={2}
                    />
                </>
            }
        >
            <RefreshButton size={'xs'} />
        </EmptyState>
    </TrackSection>
);

export const NoTableSelected = () => { const shuziBiLocale = shuziBiUseLocale(); return (
    <EmptyState
        maw={520}
        icon={<NoTableIcon />}
        title={shuziBiTranslate("lightdash:ui_select_a_table_e15990ff")}
        description={
            <> <ShuziBiText i18nKey="lightdash:ui_to_run_a_query_first_select_the_table_that_you_would_like_to_explore_e67a6c37" />{' '}
                <DocumentationHelpButton
                    href={ExploreDocumentationUrl}
                    pos="relative"
                    top={2}
                />
            </>
        }
    />
); };

export const EmptyStateExploreLoading = () => { const shuziBiLocale = shuziBiUseLocale(); return (
    <EmptyStateLoader title={shuziBiTranslate("lightdash:ui_loading_tables_b9525f00")} />
); };

export const ExploreIdleState = () => { const shuziBiLocale = shuziBiUseLocale(); return (
    <EmptyState title={shuziBiTranslate("lightdash:ui_run_query_to_see_your_results_20cc9169")} />
); };

export const ExploreEmptyQueryState = () => { const shuziBiLocale = shuziBiUseLocale(); return (
    <EmptyState
        title={shuziBiTranslate("lightdash:ui_query_returned_no_results_6c5ec4a0")}
        description={shuziBiTranslate("lightdash:ui_this_query_ran_successfully_but_returned_no_results_dd205c3d")}
    />
); };

export const ExploreLoadingState = ({
    queryStatus,
}: {
    queryStatus?: QueryHistoryStatus;
}) => {
    const { title, description } = getQueryLoadingStateCopy(queryStatus);

    return (
        <EmptyStateLoader
            title={title}
            description={description}
            data-testid="results-table-loading"
        />
    );
};

export const ExploreErrorState = ({
    errorDetail,
}: {
    errorDetail?: ApiErrorDetail | null;
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <EmptyState
        icon={<MantineIcon icon={IconTableOff} />}
        title={shuziBiTranslate("lightdash:ui_error_loading_results_850c6686")}
        description={
            <Fragment>
                <Text className={classes.errorMessage}>
                    {errorDetail?.message ||
                        'There was an error loading the results'}
                </Text>
                {errorDetail?.data.documentationUrl && (
                    <Fragment>
                        <br />
                        <Anchor
                            href={errorDetail.data.documentationUrl}
                            target="_blank"
                            rel="noreferrer"
                        > <ShuziBiText i18nKey="lightdash:ui_learn_how_to_resolve_this_in_our_documentation_b7b2a57e" /> </Anchor>
                    </Fragment>
                )}
            </Fragment>
        }
    />
); };

export const MissingRequiredParameters = ({
    missingRequiredParameters,
}: {
    missingRequiredParameters: string[];
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <EmptyState
        title={shuziBiTranslate("lightdash:ui_missing_required_parameters_3db98bb9")}
        description={
            <> <ShuziBiText i18nKey="lightdash:ui_this_query_requires_additional_parameters_to_run_216d706d" />{' '}
                <Text>
                    {shuziBiTranslate("lightdash:template_8fe417ccea45", {v0: String((missingRequiredParameters.length === 1 ? 'parameter:' : 'parameters:'))})}
                </Text>
                <br />
                <Text span fw={500} size="sm">
                    {missingRequiredParameters.join(', ')}
                </Text>
            </>
        }
    />
); };
