// @ts-nocheck
import { Ability, AbilityBuilder } from '@casl/ability';
import { NotFoundError } from '../types/errors';
import { type ProjectMemberProfile } from '../types/projectMemberProfile';
import { type ProjectType } from '../types/projects';
import { type Role, type RoleWithScopes } from '../types/roles';
import { type LightdashUser } from '../types/user';
import { collapseAbilityRules } from './collapseAbilityRules';
import applyOrganizationMemberAbilities, {
    type OrganizationMemberAbilitiesArgs,
} from './organizationMemberAbility';
import { normalizeScopeName } from './parseScopes';
import { projectMemberAbilities } from './projectMemberAbility';
import { buildAbilityFromScopes } from './scopeAbilityBuilder';
import { type MemberAbility } from './types';





export type ProjectAbilityProfile = Pick<
    ProjectMemberProfile,
    'projectUuid' | 'role' | 'userUuid' | 'roleUuid'
> & {
    projectType?: ProjectType;
    projectCreatedByUserUuid?: string | null;

    extraRoleUuids?: string[];
};

type UserAbilityBuilderArgs = {
    user: Pick<
        LightdashUser,
        'role' | 'organizationUuid' | 'userUuid' | 'roleUuid'
    >;

    orgExtraRoleUuids?: string[];
    projectProfiles: ProjectAbilityProfile[];
    permissionsConfig: OrganizationMemberAbilitiesArgs['permissionsConfig'];
    customRoleScopes?: Record<Role['roleUuid'], RoleWithScopes['scopes']>;
    customRolesEnabled?: boolean;
    isEnterprise?: boolean;




    patScopeAuthoritative?: boolean;
};

export const JWT_HEADER_NAME = 'lightdash-embed-token';

export const EMBED_DASHBOARD_HEADER_NAME = 'lightdash-embed-dashboard';

export type UserAbilityBuilderResult = {
    builder: AbilityBuilder<MemberAbility>;
    invalidScopes: string[];
};

export const getUserAbilityBuilder = ({
    user,
    orgExtraRoleUuids = [],
    projectProfiles,
    permissionsConfig,
    customRoleScopes,
    customRolesEnabled,
    isEnterprise,
    patScopeAuthoritative,
}: UserAbilityBuilderArgs): UserAbilityBuilderResult => {
    const builder = new AbilityBuilder<MemberAbility>(Ability);
    const invalidScopes: string[] = [];


    const patScopeIsAuthoritative = Boolean(
        isEnterprise && patScopeAuthoritative,
    );
    const applyPatConfigFallback = !patScopeIsAuthoritative;


    const withoutDownstreamPatScope = (scopes: string[]) =>
        patScopeIsAuthoritative
            ? scopes.filter(
                  (scope) =>
                      normalizeScopeName(scope) !==
                      'manage:PersonalAccessToken',
              )
            : scopes;


    const applyExtraRoles = (
        extraRoleUuids: string[],
        apply: (scopes: string[]) => string[],
    ) => {
        if (!customRolesEnabled) {
            return;
        }
        extraRoleUuids.forEach((roleUuid) => {
            const scopes = customRoleScopes?.[roleUuid];
            if (!scopes) {
                // eslint-disable-next-line no-console
                console.error(
                    `Custom role with uuid ${roleUuid} was not found`,
                );
                return;
            }
            invalidScopes.push(...apply(scopes));
        });
    };
    if (user.role && user.organizationUuid) {





        const orgCustomRoleScopes =
            customRolesEnabled && user.roleUuid
                ? customRoleScopes?.[user.roleUuid]
                : undefined;

        if (orgCustomRoleScopes) {
            invalidScopes.push(
                ...buildAbilityFromScopes(
                    {
                        organizationUuid: user.organizationUuid,
                        userUuid: user.userUuid,
                        scopes: orgCustomRoleScopes,
                        isEnterprise,
                        organizationRole: user.role,
                        permissionsConfig,


                        applyPatConfigFallback,
                    },
                    builder,
                ),
            );
        } else {
            applyOrganizationMemberAbilities({
                role: user.role,
                member: {
                    organizationUuid: user.organizationUuid,
                    userUuid: user.userUuid,
                },
                builder,
                permissionsConfig,
            });
        }
        applyExtraRoles(orgExtraRoleUuids, (scopes) =>
            buildAbilityFromScopes(
                {
                    organizationUuid: user.organizationUuid as string,
                    userUuid: user.userUuid,
                    scopes: withoutDownstreamPatScope(scopes),
                    isEnterprise,
                    organizationRole: user.role,
                    permissionsConfig,
                    applyPatConfigFallback,
                },
                builder,
            ),
        );

        projectProfiles.forEach((projectProfile) => {
            if (projectProfile.roleUuid && customRolesEnabled) {
                if (!user.organizationUuid) {
                    throw new NotFoundError(
                        `Organization with uuid ${user.organizationUuid} was not found`,
                    );
                }

                const scopes = customRoleScopes?.[projectProfile.roleUuid];
                if (!scopes) {
                    // eslint-disable-next-line no-console
                    console.error(
                        `Custom role with uuid ${projectProfile.roleUuid} was not found`,
                    );
                    return;
                }

                invalidScopes.push(
                    ...buildAbilityFromScopes(
                        {
                            projectUuid: projectProfile.projectUuid,
                            projectType: projectProfile.projectType,
                            projectCreatedByUserUuid:
                                projectProfile.projectCreatedByUserUuid,
                            userUuid: user.userUuid,
                            scopes: withoutDownstreamPatScope(scopes),
                            isEnterprise,
                            organizationRole: user.role,
                            permissionsConfig,
                            applyPatConfigFallback,
                        },
                        builder,
                    ),
                );
            } else {
                projectMemberAbilities[projectProfile.role](
                    projectProfile,
                    builder,
                );
            }
            applyExtraRoles(projectProfile.extraRoleUuids ?? [], (scopes) =>
                buildAbilityFromScopes(
                    {
                        projectUuid: projectProfile.projectUuid,
                        projectType: projectProfile.projectType,
                        projectCreatedByUserUuid:
                            projectProfile.projectCreatedByUserUuid,
                        userUuid: user.userUuid,
                        scopes: withoutDownstreamPatScope(scopes),
                        isEnterprise,
                        organizationRole: user.role,
                        permissionsConfig,
                        applyPatConfigFallback,
                    },
                    builder,
                ),
            );
        });
    }


    builder.rules = collapseAbilityRules(builder.rules);
    return { builder, invalidScopes };
};


export const defineUserAbility = (
    user: Pick<
        LightdashUser,
        'role' | 'organizationUuid' | 'userUuid' | 'roleUuid'
    >,
    projectProfiles: ProjectAbilityProfile[],
    customRoleScopes?: Record<Role['roleUuid'], RoleWithScopes['scopes']>,
): MemberAbility => {
    const { builder } = getUserAbilityBuilder({
        user,
        projectProfiles,
        permissionsConfig: {
            pat: {
                enabled: false,
                allowedOrgRoles: [],
            },
        },
        customRoleScopes,
    });
    return builder.build();
};
