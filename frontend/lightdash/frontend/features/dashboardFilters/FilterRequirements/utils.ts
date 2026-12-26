// @ts-nocheck
import {
    isValuelessDashboardFilterRule,
    type DashboardFilterRule,
} from '@lightdash/common';
import { getConditionalRuleLabelFromItem } from '../../../components/common/Filters/FilterInputs/utils';
import { type SelectableFilter } from './FilterSelect';
import { type DashboardFilterFieldResolver } from './useDashboardFilterField';


export {
    getFilterRequirementRules,
    isRequirementRuleSatisfied,
    type FilterRequirementRule,
} from '@lightdash/common';






export const getRequirementIneligibilityReason = (
    filterRule: DashboardFilterRule,
): string | null => {
    if (filterRule.required || filterRule.requiredGroupId) {
        return 'Already part of a filter rule';
    }
    if (!isValuelessDashboardFilterRule(filterRule)) {
        return 'Has a default value, so the rule would always be satisfied';
    }
    return null;
};

export const getDashboardFilterRuleLabel = (
    filterRule: DashboardFilterRule,
    getField: DashboardFilterFieldResolver,
): string => {
    if (filterRule.label) return filterRule.label;

    const field = getField(filterRule);
    return field
        ? getConditionalRuleLabelFromItem(filterRule, field).field
        : filterRule.target.fieldId;
};


export const getSelectableFilters = (
    allFilterRules: DashboardFilterRule[],
    excludedIds: string[],
    getField: DashboardFilterFieldResolver,
): SelectableFilter[] =>
    allFilterRules
        .filter((rule) => !excludedIds.includes(rule.id))
        .map((rule) => {
            const reason = getRequirementIneligibilityReason(rule);
            return {
                value: rule.id,
                label: getDashboardFilterRuleLabel(rule, getField),
                disabled: reason !== null,
                reason,
            };
        });
