// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DirectAccessPrincipalType,
    DirectAccessResourceType,
    SpaceMemberRole,
    type DirectAccessAssignment,
    type DirectAccessPrincipal,
} from '@lightdash/common';
import {
    ActionIcon,
    Button,
    Center,
    Group,
    Loader,
    Select,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import { IconTrash, IconUsers } from '@tabler/icons-react';
import { useMemo, useState, type FC } from 'react';
import { LightdashUserAvatar } from '../../../components/Avatar';
import Callout from '../../../components/common/Callout';
import MantineIcon from '../../../components/common/MantineIcon';
import MantineModal from '../../../components/common/MantineModal';
import {
    getInitials,
    getUserNameOrEmail,
} from '../../../components/common/ShareSpaceModal/Utils';
import { useOrganizationUsers } from '../../../hooks/useOrganizationUsers';
import useApp from '../../../providers/App/useApp';
import { type DirectAccessResourceRef } from '../api';
import {
    useDirectAccessAssignments,
    useDirectAccessAvailability,
    useDirectAccessGroups,
    useResetDirectAccess,
    useRevokeDirectAccessAssignment,
    useUpsertDirectAccessAssignment,
} from '../hooks/useDirectAccess';
import classes from './DirectAccessModal.module.css';

const ROLE_OPTIONS = [
    { value: SpaceMemberRole.VIEWER, get label() { return shuziBiTranslate("lightdash:ui_can_view_c377688a"); } },
    { value: SpaceMemberRole.EDITOR, get label() { return shuziBiTranslate("lightdash:ui_can_edit_bcbf1d1e"); } },
    { value: SpaceMemberRole.ADMIN, get label() { return shuziBiTranslate("lightdash:ui_full_access_001f58b3"); } },
];

const userDisplayName = (principal: {
    userUuid: string;
    firstName: string;
    lastName: string;
    email: string | null;
}) =>
    getUserNameOrEmail(
        principal.userUuid,
        principal.firstName,
        principal.lastName,
        principal.email ?? undefined,
        false,
    );

const principalKey = (principal: DirectAccessPrincipal) =>
    principal.type === DirectAccessPrincipalType.USER
        ? `${DirectAccessPrincipalType.USER}:${principal.userUuid}`
        : `${DirectAccessPrincipalType.GROUP}:${principal.groupUuid}`;

const principalUuid = (principal: DirectAccessPrincipal) =>
    principal.type === DirectAccessPrincipalType.USER
        ? principal.userUuid
        : principal.groupUuid;

type AssignmentRowProps = {
    assignment: DirectAccessAssignment;
    isSelf: boolean;
    isMutating: boolean;
    onRoleChange: (role: SpaceMemberRole) => void;
    onRevoke: () => void;
};

const AssignmentRow: FC<AssignmentRowProps> = ({
    assignment,
    isSelf,
    isMutating,
    onRoleChange,
    onRevoke,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { principal, role } = assignment;
    const isUser = principal.type === DirectAccessPrincipalType.USER;

    return (
        <Group gap="sm" justify="space-between" wrap="nowrap">
            <Group gap="sm" wrap="nowrap" miw={0} flex={1}>
                {isUser ? (
                    <LightdashUserAvatar
                        size="sm"
                        tt="uppercase"
                        userUuid={principal.userUuid}
                    >
                        {getInitials(
                            principal.userUuid,
                            principal.firstName,
                            principal.lastName,
                            principal.email ?? undefined,
                            false,
                        )}
                    </LightdashUserAvatar>
                ) : (
                    <LightdashUserAvatar size="sm">
                        <MantineIcon icon={IconUsers} />
                    </LightdashUserAvatar>
                )}
                <Stack gap={0} miw={0} flex={1}>
                    <Text fw={600} fz="sm" truncate>
                        {isUser ? userDisplayName(principal) : principal.name}
                        {isSelf ? (
                            <Text fw={400} fz="sm" span c="dimmed">
                                {' '} <ShuziBiText i18nKey="lightdash:ui_you_72d5e50c" /> </Text>
                        ) : null}
                    </Text>
                    {isUser && principal.email ? (
                        <Text fz="xs" c="dimmed" truncate>
                            {principal.email}
                        </Text>
                    ) : (
                        <Text fz="xs" c="dimmed">
                            {isUser ? 'User' : shuziBiTranslate("lightdash:ui_group_ac016bc1")}
                        </Text>
                    )}
                </Stack>
            </Group>

            <Group gap="xs" wrap="nowrap" flex="0 0 auto">
                <Select
                    size="xs"
                    w={120}
                    aria-label={shuziBiTranslate("lightdash:template_4e6964b86e99", {v0: String((isUser ? userDisplayName(principal) : principal.name))})}
                    data={ROLE_OPTIONS}
                    value={role}
                    disabled={isMutating}
                    allowDeselect={false}
                    onChange={(value) => {
                        if (value && value !== role) {
                            onRoleChange(value as SpaceMemberRole);
                        }
                    }}
                />
                <Tooltip label={shuziBiTranslate("lightdash:ui_remove_access_0e5bfc89")}>
                    <ActionIcon
                        color="red"
                        aria-label={shuziBiTranslate("lightdash:template_29ca06b17720", {v0: String((isUser ? userDisplayName(principal) : principal.name))})}
                        disabled={isMutating}
                        onClick={onRevoke}
                    >
                        <MantineIcon icon={IconTrash} />
                    </ActionIcon>
                </Tooltip>
            </Group>
        </Group>
    );
};

type AddDirectAccessProps = {
    projectUuid: string;
    resource: DirectAccessResourceRef;
    assignedKeys: Set<string>;
    isMutating: boolean;
    onAdd: (
        principalType: DirectAccessPrincipalType,
        uuid: string,
        role: SpaceMemberRole,
    ) => void;
};

const AddDirectAccess: FC<AddDirectAccessProps> = ({
    projectUuid,
    resource,
    assignedKeys,
    isMutating,
    onAdd,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [selectedPrincipal, setSelectedPrincipal] = useState<string | null>(
        null,
    );
    const [selectedRole, setSelectedRole] = useState<SpaceMemberRole>(
        SpaceMemberRole.VIEWER,
    );
    const organizationUsers = useOrganizationUsers({ projectUuid });
    const groups = useDirectAccessGroups(projectUuid, resource);

    const options = useMemo(() => {
        const userOptions = (organizationUsers.data ?? [])
            .map((member) => ({
                value: `${DirectAccessPrincipalType.USER}:${member.userUuid}`,
                label:
                    getUserNameOrEmail(
                        member.userUuid,
                        member.firstName,
                        member.lastName,
                        member.email,
                        false,
                    ) ?? member.email,
            }))
            .filter((option) => !assignedKeys.has(option.value));
        const groupOptions = (groups.data ?? [])
            .map((group) => ({
                value: `${DirectAccessPrincipalType.GROUP}:${group.groupUuid}`,
                label: group.name,
            }))
            .filter((option) => !assignedKeys.has(option.value));
        return [
            { group: 'Users', items: userOptions },
            { group: 'Groups', items: groupOptions },
        ].filter((section) => section.items.length > 0);
    }, [organizationUsers.data, groups.data, assignedKeys, shuziBiLocale]);

    const handleAdd = () => {
        if (!selectedPrincipal) return;
        const [type, uuid] = selectedPrincipal.split(':');
        onAdd(type as DirectAccessPrincipalType, uuid, selectedRole);
        setSelectedPrincipal(null);
    };

    return (
        <Group gap="xs" wrap="nowrap" align="flex-end">
            <Select
                flex={1}
                miw={0}
                size="xs"
                label={shuziBiTranslate("lightdash:ui_share_with_11889b59")}
                autoFocus
                placeholder={shuziBiTranslate("lightdash:ui_select_users_or_groups_to_share_with_ed52f65e")}
                searchable
                clearable
                aria-label={shuziBiTranslate("lightdash:ui_select_a_user_or_group_to_share_with_5b305264")}
                nothingFoundMessage="No matching users or groups"
                error={
                    groups.isError
                        ? 'Unable to load groups. Close and reopen this dialog to retry.'
                        : undefined
                }
                data={options}
                value={selectedPrincipal}
                disabled={isMutating}
                onChange={setSelectedPrincipal}
            />
            <Select
                size="xs"
                w={120}
                flex="0 0 auto"
                aria-label={shuziBiTranslate("lightdash:ui_role_for_new_assignment_aea53209")}
                data={ROLE_OPTIONS}
                value={selectedRole}
                allowDeselect={false}
                onChange={(value) => {
                    if (value) setSelectedRole(value as SpaceMemberRole);
                }}
            />
            <Button
                size="xs"
                flex="0 0 auto"
                disabled={!selectedPrincipal || isMutating}
                onClick={handleAdd}
            > <ShuziBiText i18nKey="lightdash:ui_share_2ec7b25e" /> </Button>
        </Group>
    );
};

export type DirectAccessModalProps = {
    opened: boolean;
    onClose: () => void;
    projectUuid: string;
    resource: DirectAccessResourceRef & { name: string };
};

type PendingConfirmation =
    | { kind: 'reset' }
    | { kind: 'self-revoke'; assignment: DirectAccessAssignment };

const DirectAccessModal: FC<DirectAccessModalProps> = ({
    opened,
    onClose,
    projectUuid,
    resource,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { user } = useApp();
    const sessionUserUuid = user.data?.userUuid;
    const ref = useMemo(
        () => ({
            resourceType: resource.resourceType,
            resourceUuid: resource.resourceUuid,
        }),
        [resource.resourceType, resource.resourceUuid, shuziBiLocale],
    );
    const [confirmation, setConfirmation] =
        useState<PendingConfirmation | null>(null);

    const availability = useDirectAccessAvailability();
    const isUnavailable = !availability.isLoading && !availability.isAvailable;
    const assignmentsQuery = useDirectAccessAssignments(projectUuid, ref, {
        enabled: opened && availability.isAvailable,
    });
    const canManageAssignments =
        availability.isAvailable &&
        !assignmentsQuery.isInitialLoading &&
        !assignmentsQuery.isError;
    const upsertMutation = useUpsertDirectAccessAssignment(projectUuid, ref);
    const revokeMutation = useRevokeDirectAccessAssignment(projectUuid, ref);
    const resetMutation = useResetDirectAccess(projectUuid, ref);
    const isMutating =
        upsertMutation.isLoading ||
        revokeMutation.isLoading ||
        resetMutation.isLoading;

    const assignments = useMemo(
        () => assignmentsQuery.data ?? [],
        [assignmentsQuery.data, shuziBiLocale],
    );
    const assignedKeys = useMemo(
        () =>
            new Set(
                assignments.map((assignment) =>
                    principalKey(assignment.principal),
                ),
            ),
        [assignments, shuziBiLocale],
    );

    const revokeAssignment = (assignment: DirectAccessAssignment) => {
        revokeMutation.mutate({
            principalType: assignment.principal.type,
            principalUuid: principalUuid(assignment.principal),
        });
    };

    const handleRevoke = (assignment: DirectAccessAssignment) => {
        const isSelf =
            assignment.principal.type === DirectAccessPrincipalType.USER &&
            assignment.principal.userUuid === sessionUserUuid;
        if (isSelf) {
            setConfirmation({ kind: 'self-revoke', assignment });
        } else {
            revokeAssignment(assignment);
        }
    };

    const handleConfirm = () => {
        if (!confirmation) return;
        if (confirmation.kind === 'reset') {
            resetMutation.mutate();
        } else {
            revokeAssignment(confirmation.assignment);
        }
        setConfirmation(null);
    };

    return (
        <>
            <MantineModal
                opened={
                    opened && (confirmation === null || !canManageAssignments)
                }
                onClose={onClose}
                title={shuziBiTranslate("lightdash:template_2fd65f2bb87d", {v0: String(resource.name)})}
                icon={IconUsers}
                size="lg"
                leftActions={
                    canManageAssignments && assignments.length > 0 ? (
                        <Button
                            variant="subtle"
                            color="red"
                            size="xs"
                            disabled={isMutating}
                            onClick={() => setConfirmation({ kind: 'reset' })}
                        > <ShuziBiText i18nKey="lightdash:ui_remove_all_access_27f9eda5" /> </Button>
                    ) : undefined
                }
                actions={
                    <Button variant="default" onClick={onClose}> <ShuziBiText i18nKey="lightdash:ui_done_b01f4f95" /> </Button>
                }
            >
                <Stack gap="md" className={classes.content}>
                    {resource.resourceType ===
                        DirectAccessResourceType.DASHBOARD && (
                        <Text fz="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_can_edit_allows_changes_to_dashboard_contents_full_access_also_allows_deleting_the_dashboard_and_managing_sharing_permissions_from_other_roles_still_apply_75259b83" /> </Text>
                    )}
                    {isUnavailable ? (
                        <Callout variant="info" title={shuziBiTranslate("lightdash:ui_sharing_isn_t_available_752fec03")}>
                            <Text fz="sm"> <ShuziBiText i18nKey="lightdash:ui_content_sharing_isn_t_enabled_for_this_organization_ff94ae44" /> </Text>
                        </Callout>
                    ) : null}
                    {canManageAssignments && (
                        <AddDirectAccess
                            projectUuid={projectUuid}
                            resource={ref}
                            assignedKeys={assignedKeys}
                            isMutating={isMutating}
                            onAdd={(principalType, uuid, role) =>
                                upsertMutation.mutate({
                                    principalType,
                                    principalUuid: uuid,
                                    role,
                                })
                            }
                        />
                    )}

                    {assignmentsQuery.isInitialLoading ? (
                        <Center py="lg">
                            <Loader size="sm" />
                        </Center>
                    ) : assignmentsQuery.isError ? (
                        <Callout variant="danger" title={shuziBiTranslate("lightdash:ui_could_not_load_access_3d3164a3")}>
                            <Stack gap="xs" align="flex-start">
                                <Text fz="sm">
                                    {assignmentsQuery.error.error?.message ??
                                        shuziBiTranslate("lightdash:ui_something_went_wrong_1dc544d0")}
                                </Text>
                                <Button
                                    size="xs"
                                    variant="default"
                                    autoFocus
                                    onClick={() => {
                                        setConfirmation(null);
                                        void assignmentsQuery.refetch();
                                    }}
                                > <ShuziBiText i18nKey="lightdash:ui_retry_ef217ee7" /> </Button>
                            </Stack>
                        </Callout>
                    ) : !canManageAssignments ? null : assignments.length ===
                      0 ? (
                        <Text fz="sm" c="dimmed" ta="center" py="md">
                            {resource.resourceType ===
                            DirectAccessResourceType.APP
                                ? 'Not shared with anyone yet.'
                                : 'Not shared with anyone yet. People with access to the space can still see it.'}
                        </Text>
                    ) : (
                        <Stack gap="sm" role="list" aria-label={shuziBiTranslate("lightdash:ui_direct_access_63d95e40")}>
                            {assignments.map((assignment) => (
                                <AssignmentRow
                                    key={principalKey(assignment.principal)}
                                    assignment={assignment}
                                    isSelf={
                                        assignment.principal.type ===
                                            DirectAccessPrincipalType.USER &&
                                        assignment.principal.userUuid ===
                                            sessionUserUuid
                                    }
                                    isMutating={isMutating}
                                    onRoleChange={(role) =>
                                        upsertMutation.mutate({
                                            principalType:
                                                assignment.principal.type,
                                            principalUuid: principalUuid(
                                                assignment.principal,
                                            ),
                                            role,
                                        })
                                    }
                                    onRevoke={() => handleRevoke(assignment)}
                                />
                            ))}
                        </Stack>
                    )}
                </Stack>
            </MantineModal>

            <MantineModal
                opened={opened && confirmation !== null && canManageAssignments}
                onClose={() => setConfirmation(null)}
                variant="delete"
                size="sm"
                title={
                    confirmation?.kind === 'reset'
                        ? shuziBiTranslate("lightdash:ui_remove_all_access_27f9eda5")
                        : 'Remove your own access'
                }
                description={
                    confirmation?.kind === 'reset'
                        ? shuziBiTranslate("lightdash:template_3e488d29df5b", {v0: String(resource.name)})
                        : shuziBiTranslate("lightdash:template_f95d4357d2f2", {v0: String(resource.name)})
                }
                confirmLabel={shuziBiTranslate("lightdash:ui_remove_6f2c1806")}
                onConfirm={handleConfirm}
            />
        </>
    );
};

export default DirectAccessModal;
