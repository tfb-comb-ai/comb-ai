// @ts-nocheck
import { SpaceMemberRole, type SpaceAccess } from '../types/space';


export const getDashboardDeleteAccess = <
    T extends Pick<SpaceAccess, 'role' | 'grantedVia'>,
>(
    access: readonly T[],
): T[] =>
    access.filter(
        ({ role, grantedVia }) =>
            grantedVia !== 'dashboard' || role === SpaceMemberRole.ADMIN,
    );
