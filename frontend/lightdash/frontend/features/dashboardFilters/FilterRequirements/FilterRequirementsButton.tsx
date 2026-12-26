// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type DashboardFilterRule,
    type FilterableItem,
} from '@lightdash/common';
import {
    Badge,
    Button,
    CloseButton,
    getDefaultZIndex,
    Group,
    Popover,
    Stack,
    Text,
    Textarea,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconInfoCircle, IconPlus, IconTrash } from '@tabler/icons-react';
import { clsx } from 'clsx';
import { Fragment, useCallback, useMemo, useState, type FC } from 'react';
import { v4 as uuidv4 } from 'uuid';
import FieldIcon from '../../../components/common/Filters/FieldIcon';
import MantineIcon from '../../../components/common/MantineIcon';
import MantineModal from '../../../components/common/MantineModal';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';
import useTracking from '../../../providers/Tracking/useTracking';
import { EventName } from '../../../types/Events';
import classes from './FilterRequirements.module.css';
import FilterSelect, { type SelectableFilter } from './FilterSelect';
import { AndSeparator } from './RuleSeparators';
import { useDashboardFilterField } from './useDashboardFilterField';
import { useFilterBarPopovers } from './useFilterBarPopovers';
import { useUpdateDashboardFilterRule } from './useUpdateDashboardFilterRule';
import {
    getDashboardFilterRuleLabel,
    getFilterRequirementRules,
    getSelectableFilters,
    type FilterRequirementRule,
} from './utils';

type MemberChipProps = {
    item: FilterableItem | undefined;
    label: string;
    onRemove: () => void;
};

const MemberChip: FC<MemberChipProps> = ({ item, label, onRemove }) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Group gap={4} wrap="nowrap" className={classes.memberChip}>
        {item && <FieldIcon item={item} size="sm" />}
        <Text size="xs" truncate>
            {label}
        </Text>
        <CloseButton
            size="xs"
            aria-label={shuziBiTranslate("lightdash:template_86790c6d4f11", {v0: String(label)})}
            onClick={onRemove}
        />
    </Group>
); };

type RuleCardProps = {
    members: DashboardFilterRule[];
    selectableFilters: SelectableFilter[];
    getFilterLabel: (filterRule: DashboardFilterRule) => string;
    getFilterItem: (
        filterRule: DashboardFilterRule,
    ) => FilterableItem | undefined;
    onAddMember: (filterId: string) => void;
    onRemoveMember: (filterId: string) => void;
    onDeleteRule: () => void;
};

const RuleCard: FC<RuleCardProps> = ({
    members,
    selectableFilters,
    getFilterLabel,
    getFilterItem,
    onAddMember,
    onRemoveMember,
    onDeleteRule,
}) => (
    <Stack gap="xs" className={classes.ruleRow}>
        <Text size="xs" fw={500}>
            {members.length > 1
                ? 'Viewers must set at least one of:'
                : 'Viewers must set:'}
        </Text>
        <Group gap="xs">
            {members.map((member) => (
                <MemberChip
                    key={member.id}
                    item={getFilterItem(member)}
                    label={getFilterLabel(member)}
                    onRemove={() => onRemoveMember(member.id)}
                />
            ))}
            <FilterSelect
                selectableFilters={selectableFilters}
                placeholder={
                    members.length > 0 ? '+ or another filter' : '+ Add filter'
                }
                onSelect={onAddMember}
            />
            <Button
                size="compact-xs"
                variant="subtle"
                ml="auto"
                leftSection={<MantineIcon icon={IconTrash} />}
                onClick={onDeleteRule}
            > <ShuziBiText i18nKey="lightdash:ui_delete_rule_fec7fedf" /> </Button>
        </Group>
    </Stack>
);

const FilterRequirementsButton: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const [isLocalPopoverOpen, { open: openLocal, close: closeLocal }] =
        useDisclosure(false);
    const popovers = useFilterBarPopovers();
    const isPopoverOpen = popovers?.isRulesPopoverOpen ?? isLocalPopoverOpen;
    const open = popovers?.openRulesPopover ?? openLocal;
    const close = popovers?.closeRulesPopover ?? closeLocal;
    const [draftRuleIds, setDraftRuleIds] = useState<string[]>([]);

    const dashboard = useDashboardContext((c) => c.dashboard);
    const dashboardFilters = useDashboardContext((c) => c.dashboardFilters);
    const requiredFiltersNote = useDashboardContext(
        (c) => c.requiredFiltersNote,
    );
    const { track } = useTracking();
    const setRequiredFiltersNote = useDashboardContext(
        (c) => c.setRequiredFiltersNote,
    );




    const [noteDraft, setNoteDraft] = useState<string | null>(null);
    const [stagedRuleUpdates, setStagedRuleUpdates] = useState<Record<
        string,
        Partial<DashboardFilterRule>
    > | null>(null);

    const stageRuleUpdate = useCallback(
        (filterId: string, updates: Partial<DashboardFilterRule>) => {
            setStagedRuleUpdates((previous) => ({
                ...previous,
                [filterId]: { ...previous?.[filterId], ...updates },
            }));
        },
        [],
    );

    const savedRequirementRules = useMemo(
        () => getFilterRequirementRules(dashboardFilters),
        [dashboardFilters],
    );

    const getFilterItem = useDashboardFilterField();

    const getFilterLabel = useCallback(
        (filterRule: DashboardFilterRule) =>
            getDashboardFilterRuleLabel(filterRule, getFilterItem),
        [getFilterItem],
    );



    const allFilterRules = useMemo(() => {
        const saved = [
            ...dashboardFilters.dimensions,
            ...dashboardFilters.metrics,
        ];
        if (!stagedRuleUpdates) return saved;
        return saved.map((filterRule) =>
            stagedRuleUpdates[filterRule.id]
                ? { ...filterRule, ...stagedRuleUpdates[filterRule.id] }
                : filterRule,
        );
    }, [dashboardFilters, stagedRuleUpdates]);

    const requirementRules = useMemo(
        () =>
            stagedRuleUpdates
                ? getFilterRequirementRules({
                      dimensions: allFilterRules,
                      metrics: [],
                  })
                : savedRequirementRules,
        [stagedRuleUpdates, allFilterRules, savedRequirementRules],
    );

    const selectableFiltersFor = useCallback(
        (memberIds: string[]): SelectableFilter[] =>
            getSelectableFilters(allFilterRules, memberIds, getFilterItem),
        [allFilterRules, getFilterItem],
    );

    const updateFilterRule = useUpdateDashboardFilterRule();

    const handleAddRule = useCallback(() => {
        setDraftRuleIds((previous) => [...previous, uuidv4()]);
    }, []);

    const addMemberToGroup = useCallback(
        (groupId: string, filterId: string) => {

            stageRuleUpdate(filterId, {
                requiredGroupId: groupId,
                required: false,
                disabled: true,
                values: [],
            });
        },
        [stageRuleUpdate],
    );

    const handleAddMember = useCallback(
        (rule: FilterRequirementRule, filterId: string) => {
            const requiredSingleton = rule.members.find(
                (member) => member.required,
            );
            if (requiredSingleton) {


                const groupId = uuidv4();
                addMemberToGroup(groupId, requiredSingleton.id);
                addMemberToGroup(groupId, filterId);
                return;
            }
            addMemberToGroup(rule.id, filterId);
        },
        [addMemberToGroup],
    );

    const handleAddMemberToDraft = useCallback(
        (draftId: string, filterId: string) => {
            addMemberToGroup(draftId, filterId);
            setDraftRuleIds((previous) =>
                previous.filter((id) => id !== draftId),
            );
        },
        [addMemberToGroup],
    );

    const [memberIdPendingRemoval, setMemberIdPendingRemoval] = useState<
        string | null
    >(null);

    const stageMemberRemoval = useCallback(
        (filterId: string) => {
            stageRuleUpdate(filterId, {
                required: false,
                requiredGroupId: undefined,
            });
        },
        [stageRuleUpdate],
    );

    const handleRemoveMember = useCallback(
        (filterId: string) => {


            const rule = requirementRules.find((requirementRule) =>
                requirementRule.members.some(
                    (member) => member.id === filterId,
                ),
            );
            if (rule && rule.members.length === 1) {
                setMemberIdPendingRemoval(filterId);
                return;
            }
            stageMemberRemoval(filterId);
        },
        [requirementRules, stageMemberRemoval],
    );

    const handleDeleteRule = useCallback(
        (rule: FilterRequirementRule) => {
            rule.members.forEach((member) =>
                stageRuleUpdate(member.id, {
                    required: false,
                    requiredGroupId: undefined,
                }),
            );
        },
        [stageRuleUpdate],
    );

    const hasStagedChanges = stagedRuleUpdates !== null || noteDraft !== null;

    const handleSave = useCallback(() => {
        if (stagedRuleUpdates) {
            Object.entries(stagedRuleUpdates).forEach(([filterId, updates]) =>
                updateFilterRule(filterId, updates),
            );
        }
        if (noteDraft !== null) {
            setRequiredFiltersNote(noteDraft);
        }
        track({
            name: EventName.DASHBOARD_FILTER_REQUIREMENTS_SAVED,
            properties: {
                dashboardUuid: dashboard?.uuid,
                ruleCount: requirementRules.length,
                memberCount: requirementRules.reduce(
                    (count, rule) => count + rule.members.length,
                    0,
                ),
                hasNote: (noteDraft ?? requiredFiltersNote ?? '').length > 0,
            },
        });
        setStagedRuleUpdates(null);
        setNoteDraft(null);
        setDraftRuleIds([]);
        close();
    }, [
        stagedRuleUpdates,
        noteDraft,
        updateFilterRule,
        setRequiredFiltersNote,
        close,
        track,
        dashboard?.uuid,
        requirementRules,
        requiredFiltersNote,
    ]);

    const handleClose = useCallback(() => {
        close();
        setStagedRuleUpdates(null);
        setNoteDraft(null);
        setDraftRuleIds([]);
        setMemberIdPendingRemoval(null);
    }, [close]);

    const requirementCount = savedRequirementRules.length;
    const hasRuleRows = requirementRules.length > 0 || draftRuleIds.length > 0;

    return (
        <Popover
            position="bottom-start"
            opened={isPopoverOpen}
            onClose={handleClose}
            onDismiss={handleClose}



            closeOnClickOutside={memberIdPendingRemoval === null}
            transitionProps={{ transition: 'pop-top-left' }}
            withArrow
            offset={1}
            arrowOffset={14}
        >
            <Popover.Target>
                <Button
                    size="xs"
                    variant="default"
                    radius={100}
                    className={clsx(
                        classes.requirementsButton,
                        requirementCount > 0 &&
                            classes.requirementsButtonActive,
                    )}
                    rightSection={
                        requirementCount > 0 ? (
                            <Badge size="xs" color="yellow" autoContrast circle>
                                {requirementCount}
                            </Badge>
                        ) : undefined
                    }
                    onClick={() => (isPopoverOpen ? handleClose() : open())}
                > <ShuziBiText i18nKey="lightdash:ui_filter_rules_426e0e2f" /> </Button>
            </Popover.Target>

            <Popover.Dropdown p={0}>
                <Stack w={400} gap="sm" p="md">
                    <Stack gap={2}>
                        <Text size="sm" fw={600}> <ShuziBiText i18nKey="lightdash:ui_filter_rules_426e0e2f" /> </Text>
                        <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_dashboard_won_t_load_until_all_rules_are_met_68883a46" /> </Text>
                    </Stack>
                    {!hasRuleRows && (
                        <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_require_viewers_to_set_filters_before_the_dashboard_loads_either_individually_or_at_least_one_from_a_set_dcccee71" /> </Text>
                    )}
                    {requirementRules.map((rule, index) => (
                        <Fragment key={rule.id}>
                            {index > 0 && <AndSeparator />}
                            <RuleCard
                                members={rule.members}
                                selectableFilters={selectableFiltersFor(
                                    rule.members.map((member) => member.id),
                                )}
                                getFilterLabel={getFilterLabel}
                                getFilterItem={getFilterItem}
                                onAddMember={(filterId) =>
                                    handleAddMember(rule, filterId)
                                }
                                onRemoveMember={handleRemoveMember}
                                onDeleteRule={() => handleDeleteRule(rule)}
                            />
                        </Fragment>
                    ))}
                    {draftRuleIds.map((draftId, index) => (
                        <Fragment key={draftId}>
                            {(requirementRules.length > 0 || index > 0) && (
                                <AndSeparator />
                            )}
                            <RuleCard
                                members={[]}
                                selectableFilters={selectableFiltersFor([])}
                                getFilterLabel={getFilterLabel}
                                getFilterItem={getFilterItem}
                                onAddMember={(filterId) =>
                                    handleAddMemberToDraft(draftId, filterId)
                                }
                                onRemoveMember={handleRemoveMember}
                                onDeleteRule={() =>
                                    setDraftRuleIds((previous) =>
                                        previous.filter((id) => id !== draftId),
                                    )
                                }
                            />
                        </Fragment>
                    ))}
                    <Button
                        size="xs"
                        variant="subtle"
                        fullWidth
                        leftSection={<MantineIcon icon={IconPlus} />}
                        onClick={handleAddRule}
                    >
                        {hasRuleRows ? 'Add another rule' : shuziBiTranslate("lightdash:ui_add_rule_cad46474")}
                    </Button>
                    {hasRuleRows && (
                        <Textarea
                            size="xs"
                            label={shuziBiTranslate("lightdash:ui_note_for_viewers_2e1120b0")}
                            placeholder={shuziBiTranslate("lightdash:ui_explain_why_these_filters_are_required_e_g_pick_your_region_to_keep_this_dashboard_fast_22919b50")}
                            autosize
                            minRows={2}
                            maxRows={4}
                            value={noteDraft ?? requiredFiltersNote ?? ''}
                            onChange={(event) =>
                                setNoteDraft(event.currentTarget.value)
                            }
                        />
                    )}
                </Stack>
                {(hasRuleRows || hasStagedChanges) && (
                    <Group
                        justify="space-between"
                        wrap="nowrap"
                        className={classes.saveBar}
                    >
                        <Group gap={6} wrap="nowrap">
                            <MantineIcon icon={IconInfoCircle} color="dimmed" />
                            <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_tiles_stay_locked_until_every_rule_is_satisfied_1ba9897a" /> </Text>
                        </Group>
                        <Button
                            size="xs"
                            disabled={!hasStagedChanges}





                            onMouseDown={(event) => {
                                if (event.button === 0) handleSave();
                            }}
                            onClick={handleSave}
                        > <ShuziBiText i18nKey="lightdash:ui_save_f55495e0" /> </Button>
                    </Group>
                )}
                <MantineModal
                    opened={memberIdPendingRemoval !== null}
                    onClose={() => setMemberIdPendingRemoval(null)}
                    title={shuziBiTranslate("lightdash:ui_remove_filter_rule_e4711546")}
                    variant="delete"


                    modalRootProps={{ zIndex: getDefaultZIndex('popover') }}
                    size="md"
                    confirmLabel="Remove rule"
                    description={shuziBiTranslate("lightdash:ui_this_is_the_only_filter_in_this_rule_removing_it_deletes_the_rule_so_viewers_will_no_longer_be_required_to_set_a_filter_before_this_dashboard_loads_6196ba8b")}
                    onConfirm={() => {
                        if (memberIdPendingRemoval) {
                            stageMemberRemoval(memberIdPendingRemoval);
                        }
                        setMemberIdPendingRemoval(null);
                    }}
                />
            </Popover.Dropdown>
        </Popover>
    );
};

export default FilterRequirementsButton;
