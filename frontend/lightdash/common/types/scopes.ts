// @ts-nocheck
import {
    type AbilityAction,
    type CaslSubjectNames,
} from '../authorization/types';
import { type ProjectType } from './projects';
import { type RoleLevel } from './roles';




export enum ScopeGroup {
    CONTENT = 'content',
    PROJECT_MANAGEMENT = 'project_management',
    ORGANIZATION_MANAGEMENT = 'organization_management',
    DATA = 'data',
    SHARING = 'sharing',
    AI = 'ai',
    EMBED = 'embed',
    SPOTLIGHT = 'spotlight',
}

type BaseScopeContext = {
    userUuid: string;

    scopes: Set<ScopeName>;
    isEnterprise: boolean;

    organizationRole?: string;

    permissionsConfig?: {
        pat: {
            enabled: boolean;
            allowedOrgRoles: string[];
        };
    };
};

type OrganizationScopeContext = BaseScopeContext & {
    organizationUuid: string;
    projectUuid?: never;
    projectType?: never;
    projectCreatedByUserUuid?: never;
};

type ProjectScopeContext = BaseScopeContext & {
    projectUuid: string;
    organizationUuid?: never;

    projectType?: ProjectType;

    projectCreatedByUserUuid?: string | null;
};




export type ScopeContext = OrganizationScopeContext | ProjectScopeContext;

export type ScopeModifer = 'self' | 'public' | 'assigned' | 'space' | 'preview';
type OptionalModifier = `${'' | `@${ScopeModifer}`}`;




export type ScopeName =
    `${AbilityAction}:${CaslSubjectNames}${OptionalModifier}`;







export type ScopeDependency = {
    name: ScopeName;




    description?: string;
};

export type Scope = {




    name: ScopeName;



    description: string;



    isEnterprise: boolean;



    group: ScopeGroup;





    dependencies: ScopeDependency[];





    level?: RoleLevel;





    getConditions: (context: ScopeContext) => Record<string, unknown>[] | null;
};
