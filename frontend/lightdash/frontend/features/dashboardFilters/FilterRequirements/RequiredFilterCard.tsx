// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type DashboardFilterRule } from '@lightdash/common';
import {
    Anchor,
    Badge,
    Box,
    Button,
    Group,
    Stack,
    Switch,
    Text,
} from '@mantine/core';
import { IconAsterisk, IconPlus } from '@tabler/icons-react';
import { clsx } from 'clsx';
import { useCallback, useMemo, useState, type FC } from 'react';
import { v4 as uuidv4 } from 'uuid';
import MantineIcon from '../../../components/common/MantineIcon';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';
import FilterSelect, { type SelectableFilter } from './FilterSelect';
import classes from './RequiredFilterCard.module.css';
import { useDashboardFilterField } from './useDashboardFilterField';
import { useUpdateDashboardFilterRule } from './useUpdateDashboardFilterRule';
import { getDashboardFilterRuleLabel, getSelectableFilters } from './utils';

type Props = {
    filterRule: DashboardFilterRule;
    onToggleRequired: (checked: boolean) => void;
    onChangeFilterRule: (filterRule: DashboardFilterRule) => void;
    onEditRules?: () => void;
};

const RequiredFilterCard: FC<Props> = ({
    filterRule,
    onToggleRequired,
    onChangeFilterRule,
    onEditRules,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const dashboardFilters = useDashboardContext((c) => c.dashboardFilters);
    const updateFilterRule = useUpdateDashboardFilterRule();
    const [isAddingAlternative, setIsAddingAlternative] = useState(false);

    const isActive = !!filterRule.required || !!filterRule.requiredGroupId;

    const getField = useDashboardFilterField();

    const allFilterRules = useMemo(
        () => [...dashboardFilters.dimensions, ...dashboardFilters.metrics],
        [dashboardFilters],
    );



    const siblings = useMemo(
        () =>
            filterRule.requiredGroupId
                ? allFilterRules.filter(
                      (rule) =>
                          rule.id !== filterRule.id &&
                          rule.requiredGroupId === filterRule.requiredGroupId,
                  )
                : [],
        [allFilterRules, filterRule.id, filterRule.requiredGroupId],
    );

    const sharesRule = isActive && siblings.length > 0;
    const isOnlyMember = isActive && siblings.length === 0;



    const isSavedFilter = useMemo(
        () => allFilterRules.some((rule) => rule.id === filterRule.id),
        [allFilterRules, filterRule.id],
    );

    const selectableFilters = useMemo<SelectableFilter[]>(
        () => getSelectableFilters(allFilterRules, [filterRule.id], getField),
        [allFilterRules, filterRule.id, getField],
    );

    const handleAddAlternative = useCallback(
        (siblingId: string) => {
            const groupId = filterRule.requiredGroupId ?? uuidv4();



            updateFilterRule(siblingId, {
                requiredGroupId: groupId,
                required: false,
                disabled: true,
                values: [],
            });
            updateFilterRule(filterRule.id, {
                required: false,
                requiredGroupId: groupId,
                disabled: true,
                values: [],
            });
            onChangeFilterRule({
                ...filterRule,
                required: false,
                requiredGroupId: groupId,
                disabled: true,
                values: [],
            });
            setIsAddingAlternative(false);
        },
        [filterRule, updateFilterRule, onChangeFilterRule],
    );

    return (
        <Box className={clsx(classes.card, isActive && classes.cardActive)}>
            <Group justify="space-between" wrap="nowrap">
                <Group gap={6} wrap="nowrap">
                    <MantineIcon
                        icon={IconAsterisk}
                        size="sm"
                        color={isActive ? 'yellow.7' : 'ldGray.6'}
                    />
                    <Text size="xs" fw={600}> <ShuziBiText i18nKey="lightdash:ui_required_19edc75f" /> </Text>
                </Group>
                <Switch
                    size="xs"
                    color="yellow.6"
                    aria-label={shuziBiTranslate("lightdash:ui_required_19edc75f")}
                    checked={isActive}
                    onChange={(e) => onToggleRequired(e.currentTarget.checked)}
                />
            </Group>
            {isOnlyMember && (
                <Stack gap={6} mt="xs">
                    <Text size="xs" c="ldGray.7"> <ShuziBiText i18nKey="lightdash:ui_viewers_must_set_this_filter_to_load_the_dashboard_a17ceac6" /> </Text>
                    {isSavedFilter &&
                        (isAddingAlternative ? (
                            <FilterSelect
                                selectableFilters={selectableFilters}
                                placeholder={shuziBiTranslate("lightdash:ui_add_a_filter_ec552e8c")}
                                onSelect={handleAddAlternative}
                            />
                        ) : (
                            <Button
                                size="compact-xs"
                                variant="light"
                                radius="xl"
                                w="max-content"
                                leftSection={<MantineIcon icon={IconPlus} />}
                                onClick={() => setIsAddingAlternative(true)}
                            > <ShuziBiText i18nKey="lightdash:ui_add_an_alternative_filter_846b86d9" /> </Button>
                        ))}
                </Stack>
            )}
            {sharesRule && (
                <Stack gap={6} className={classes.groupSection}>
                    <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_shares_a_rule_viewers_can_satisfy_it_by_setting_this_or_an_alternative_19aa634e" /> </Text>
                    <Group gap={4}>
                        {siblings.map((member) => (
                            <Badge
                                key={member.id}
                                variant="outline"
                                color="yellow"
                                radius="xl"
                            >
                                {getDashboardFilterRuleLabel(member, getField)}
                            </Badge>
                        ))}
                        {onEditRules && (
                            <Anchor
                                component="button"
                                type="button"
                                size="xs"
                                className={classes.buttonAnchor}
                                onClick={onEditRules}
                            > <ShuziBiText i18nKey="lightdash:ui_edit_rule_d5050499" /> </Anchor>
                        )}
                    </Group>
                </Stack>
            )}
        </Box>
    );
};

export default RequiredFilterCard;
