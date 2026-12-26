// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
import { QueryHistoryStatus } from '@lightdash/common';

export const getQueryLoadingStateCopy = (
    queryStatus?: QueryHistoryStatus,
): { title: string; description?: string } => {
    switch (queryStatus) {
        case QueryHistoryStatus.QUEUED:
            return {
                get title() { return shuziBiTranslate("lightdash:ui_your_query_is_queued_45a1004d"); },
                get description() { return shuziBiTranslate("lightdash:ui_we_ll_start_processing_your_query_as_soon_as_possible_c303c54c"); },
            };
        case QueryHistoryStatus.EXECUTING:
            return {
                get title() { return shuziBiTranslate("lightdash:ui_executing_query_4f355ec0"); },
            };
        default:
            return {
                get title() { return shuziBiTranslate("lightdash:ui_loading_results_5da99722"); },
            };
    }
};
