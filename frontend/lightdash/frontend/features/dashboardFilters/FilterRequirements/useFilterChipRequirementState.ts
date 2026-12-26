// @ts-nocheck
import { type DashboardFilterRule } from '@lightdash/common';
import { useMemo } from 'react';
import { useUiStrings } from '../../../ee/providers/Embed/useUiStrings';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';

export type FilterChipRequirementState = {
    showRequirementIcon: boolean;
    isRequirementUnmet: boolean;
    requirementTooltip: string;
};

export const useFilterChipRequirementState = (
    filterRule: DashboardFilterRule,
): FilterChipRequirementState => {
    const unmetFilterRequirements = useDashboardContext(
        (c) => c.unmetFilterRequirements,
    );
    const getUiString = useUiStrings();

    return useMemo(() => {


        const isRequirementUnmet = unmetFilterRequirements.some((requirement) =>
            requirement.type === 'single'
                ? requirement.filter.id === filterRule.id
                : requirement.filters.some((f) => f.id === filterRule.id),
        );


        const isGroupMember =
            !!filterRule.requiredGroupId && !filterRule.required;

        return {
            showRequirementIcon:
                !!filterRule.required || !!filterRule.requiredGroupId,
            isRequirementUnmet,
            requirementTooltip: getUiString(
                isGroupMember
                    ? 'filters.required.setValueGroupTooltip'
                    : 'filters.required.setValueTooltip',
            ),
        };
    }, [unmetFilterRequirements, filterRule, getUiString]);
};
