// @ts-nocheck
import { subject } from '@casl/ability';
import { SpaceMemberRole } from '@lightdash/common';
import { useSpaceSummaries } from '../../../hooks/useSpaces';
import { useAbilityContext } from '../../../providers/Ability/useAbilityContext';
import useApp from '../../../providers/App/useApp';

type DirectAccessManageTarget = {
    projectUuid: string | undefined;

    spaceUuid: string | null;
    createdByUserUuid: string | null;

    access: { userUuid: string; role: SpaceMemberRole }[];

    grantRoles: SpaceMemberRole[];
};









export const useCanManageDirectAccess = ({
    projectUuid,
    spaceUuid,
    createdByUserUuid,
    access,
    grantRoles,
}: DirectAccessManageTarget): boolean => {
    const ability = useAbilityContext();
    const { user } = useApp();
    const { data: spaces = [] } = useSpaceSummaries(projectUuid, true, {});
    const organizationUuid = user.data?.organizationUuid;
    const userUuid = user.data?.userUuid;

    if (!projectUuid || !userUuid) return false;

    const spaceAccess = spaceUuid
        ? spaces.find((space) => space.uuid === spaceUuid)?.userAccess
        : undefined;
    const resolvedAccess = [
        ...access,
        ...(spaceAccess ? [spaceAccess] : []),
        ...grantRoles.map((role) => ({ userUuid, role })),
    ];





    return spaceUuid !== null
        ? ability.can(
              'manage',
              subject('Space', {
                  organizationUuid,
                  projectUuid,
                  access: resolvedAccess,
              }),
          )
        : ability.can(
              'manage',
              subject('DataApp', {
                  organizationUuid,
                  projectUuid,
                  access: resolvedAccess.filter(
                      ({ role }) => role === SpaceMemberRole.ADMIN,
                  ),

                  createdByUserUuid: createdByUserUuid ?? '',
              }),
          );
};
