// @ts-nocheck
import { subject } from '@casl/ability';
import { useMemo } from 'react';
import { useAbilityContext } from '../providers/Ability/useAbilityContext';
import { useProject } from './useProject';
import { useProjectUuid } from './useProjectUuid';
import { useAccount } from './user/useAccount';

type UseContextMenuPermissionsParams = {



    organizationUuid?: string;



    projectUuid?: string;



    minimal?: boolean;
};

type UseContextMenuPermissionsReturn = {
    shouldShowMenu: boolean;
    canViewUnderlyingData: boolean;
    canViewExplore: boolean;
    canDrillInto: boolean;
    isMinimal: boolean;
};









export const useContextMenuPermissions = ({
    organizationUuid: overrideOrganizationUuid,
    projectUuid: overrideProjectUuid,
    minimal = false,
}: UseContextMenuPermissionsParams = {}): UseContextMenuPermissionsReturn => {
    const { data: account } = useAccount();
    const ability = useAbilityContext();
    const projectUuidFromContext = useProjectUuid();
    const { data: project } = useProject(
        overrideProjectUuid || projectUuidFromContext,
    );


    const projectUuid = overrideProjectUuid || project?.projectUuid;
    const organizationUuid =
        overrideOrganizationUuid ||
        project?.organizationUuid ||
        account?.organization?.organizationUuid;

    const shouldShowMenu = useMemo(() => {

        return !!(account || minimal);
    }, [account, minimal]);

    const canViewUnderlyingData = useMemo(() => {
        if (!organizationUuid || !projectUuid) {
            return false;
        }
        return ability.can(
            'view',
            subject('UnderlyingData', {
                organizationUuid,
                projectUuid,
            }),
        );
    }, [ability, organizationUuid, projectUuid]);

    const canViewExplore = useMemo(() => {
        if (!organizationUuid || !projectUuid) {
            return false;
        }
        return ability.can(
            'view',
            subject('Explore', {
                organizationUuid,
                projectUuid,
            }),
        );
    }, [ability, organizationUuid, projectUuid]);

    const canDrillInto = useMemo(() => {
        if (!organizationUuid || !projectUuid) {
            return false;
        }
        return ability.can(
            'view', // SHUZI-PATCH
            subject('Explore', {
                organizationUuid,
                projectUuid,
            }),
        );
    }, [ability, organizationUuid, projectUuid]);

    const result = useMemo(() => {
        return {
            shouldShowMenu,
            canViewUnderlyingData,
            canViewExplore,
            canDrillInto,
            isMinimal: minimal,
        };
    }, [
        shouldShowMenu,
        canViewUnderlyingData,
        canViewExplore,
        canDrillInto,
        minimal,
    ]);

    return result;
};
