// @ts-nocheck
import { subject } from '@casl/ability';
import { useMemo } from 'react';
import { useAbilityContext } from '../../../providers/Ability/useAbilityContext';
import useApp from '../../../providers/App/useApp';







export const useCanCreateDataApp = (
    projectUuid: string | undefined,
): boolean => {
    const ability = useAbilityContext();
    const { user } = useApp();

    return useMemo(() => {
        if (!projectUuid) return false;
        return ability.can(
            'create',
            subject('DataApp', {
                organizationUuid: user.data?.organizationUuid,
                projectUuid,
            }),
        );
    }, [ability, user.data?.organizationUuid, projectUuid]);
};
