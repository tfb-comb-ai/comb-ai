// @ts-nocheck
import { type AbilityBuilder } from '@casl/ability';
import { type ProjectType } from '../types/projects';
import { type ScopeContext } from '../types/scopes';
import { parseScope, parseScopes } from './parseScopes';
import { getAllScopeMap } from './scopes';
import { type MemberAbility } from './types';





const handlePatConfigApplication = (
    context: ScopeContext,
    builder: AbilityBuilder<MemberAbility>,
) => {
    const { pat } = context?.permissionsConfig || {};
    const hasPatRule = builder.rules.find(
        (rule) =>
            rule.action === 'manage' && rule.subject === 'PersonalAccessToken',
    );

    if (
        !hasPatRule &&
        pat?.enabled &&
        context.organizationRole &&
        pat?.allowedOrgRoles?.includes(context.organizationRole)
    ) {
        builder.can('manage', 'PersonalAccessToken');
    }
};







const applyScopeAbilities = (
    context: ScopeContext,
    builder: AbilityBuilder<MemberAbility>,
    applyPatConfigFallback: boolean,
): void => {
    const scopeMap = getAllScopeMap({ isEnterprise: context.isEnterprise });

    context.scopes.forEach((scopeName) => {
        const scope = scopeMap[scopeName];

        if (!scope) return;

        const [action, subject] = parseScope(scopeName);
        const conditionsList = scope.getConditions(context);




        if (conditionsList === null) return;


        if (conditionsList.length === 0) {
            builder.can(action, subject);
        } else {
            conditionsList.forEach((conditions) => {
                builder.can(action, subject, conditions);
            });
        }
    });

    if (applyPatConfigFallback) {
        handlePatConfigApplication(context, builder);
    }
};

type OptionalIdContext =
    | {
          organizationUuid: string;
          projectUuid?: never;
          projectType?: never;
          projectCreatedByUserUuid?: never;
      }
    | {
          projectUuid: string;
          organizationUuid?: never;
          projectType?: ProjectType;
          projectCreatedByUserUuid?: string | null;
      };

type BuilderOptions = {
    userUuid: string;
    scopes: string[];
    isEnterprise: boolean | undefined;
    organizationRole?: string;
    permissionsConfig?: {
        pat: {
            enabled: boolean;
            allowedOrgRoles: string[];
        };
    };




    applyPatConfigFallback?: boolean;
} & OptionalIdContext;








export const buildAbilityFromScopes = (
    context: BuilderOptions,
    builder: AbilityBuilder<MemberAbility>,
): string[] => {
    const { applyPatConfigFallback = true, ...scopeContext } = context;
    const isEnterprise = context.isEnterprise ?? false;
    const { valid, invalid } = parseScopes({
        scopes: context.scopes,
        isEnterprise,
    });
    const parsedContext = {
        ...scopeContext,
        scopes: valid,
        isEnterprise,
    };

    applyScopeAbilities(parsedContext, builder, applyPatConfigFallback);

    return invalid;
};
