// @ts-nocheck
import {
    ProjectMemberRole,
    ProjectMemberRoleLabels,
} from '../types/projectMemberRole';
import type { RoleWithScopes } from '../types/roles';
import { isOrganizationOnlyScope } from './scopes';









const BASE_ROLE_SCOPES = {
    [ProjectMemberRole.VIEWER]: [

        'view:Dashboard',
        'view:Document',
        'view:JobStatus@self',
        'view:SavedChart',
        'view:Space',
        'view:Project',
        'view:PinnedItems',
        'view:DashboardComments',
        'view:Tags',
        'manage:ExportCsv',




        'view:Organization',
        'view:OrganizationMemberProfile',


        'view:MetricsTree',
        'view:SpotlightTableConfig',
        'view:AiAgentThread@self',
        'view:OrganizationDesign',


        'view:EmbedDashboardFilters',
        'view:EmbedDashboardFilterAddition',
        'view:EmbedDashboardParameters',
        'view:EmbedCsvExport',
        'view:EmbedDashboardCsvExport',
        'view:EmbedImageExport',
        'view:EmbedPagePdfExport',
        'view:EmbedDateZoom',
    ],

    [ProjectMemberRole.INTERACTIVE_VIEWER]: [

        'view:UnderlyingData',
        'view:SemanticViewer',
        'manage:Explore',
        'manage:ChangeCsvResults',
        'create:ScheduledDeliveries',
        'manage:ScheduledDeliveries@self',
        'create:DashboardComments',
        'manage:GoogleSheets',



        'create:Job',
        'view:Job',
        'view:Job@self',


        'manage:Dashboard@space',
        'manage:Document@space',
        'manage:SavedChart@space',
        'manage:SemanticViewer@space',
        'manage:DataApp@space',
        'manage:Space@assigned',


        'view:AiAgent',
        'view:OrganizationAiAgent',
        'view:AiAgentDocument',
        'create:AiAgentThread',
        'view:DataApp',
        'view:DataApp@self',
        'manage:DataApp@self',
        'view:ExternalConnection',
        'view:ContentVerification',


        'view:EmbedExplore',
        'view:EmbedUnderlyingData',
        'view:EmbedDataApps',
        'view:EmbedAiAgent',
    ],

    [ProjectMemberRole.EDITOR]: [

        'create:Space',
        'manage:Space@public',
        'manage:Job',
        'manage:PinnedItems',
        'manage:DashboardComments',
        'manage:Tags',




        'manage:SemanticViewer',




        'view:OrganizationWarehouseCredentials',


        'manage:MetricsTree',
        'manage:ExternalSource',
        'manage:AiAgentThread@self',
        'view:ContentAsCode',
        'create:ContentAsCode',
        'create:DataApp',
    ],

    [ProjectMemberRole.DEVELOPER]: [

        'manage:PreAggregation',
        'manage:VirtualView',



        'create:VirtualView',
        'delete:VirtualView',
        'manage:CustomSql',
        'manage:CustomFields',
        'view:CompiledSql',
        'manage:CustomSqlTableCalculations',
        'manage:SqlRunner',
        'manage:Validation',
        'manage:CompileProject',
        'manage:DeployProject',
        'manage:DeployProject@self',
        'create:Project@preview',
        'delete:Project@self',
        'update:Project',
        'update:Project@self',



        'manage:Dashboard@self',
        'manage:SavedChart@self',
        'manage:Space@self',
        'manage:Explore@self',
        'create:DataApp@preview',
        'manage:DataApp@preview',
        'view:JobStatus',
        'view:SourceCode',
        'manage:SourceCode',



        'promote:Dashboard',
        'promote:Dashboard@space',
        'promote:SavedChart',
        'promote:SavedChart@space',


        'manage:SpotlightTableConfig',
        'manage:ContentAsCode',



        'manage:ContentAsCode@self',
        'manage:AiAgent',
        'manage:OrganizationAiAgent',
        'manage:AiAgentDocument',
        'manage:AiAgentThread@self',
        'manage:ContentVerification',


        'manage:VerifiedContent',
        'create:AiDeepResearch',
    ],

    [ProjectMemberRole.ADMIN]: [

        'manage:DataApp',
        'manage:DataAppDependency',
        'manage:ExternalConnection',
        'manage:OrganizationDesign',
        'delete:Project',
        'view:Analytics',
        'manage:Dashboard',
        'manage:Document',
        'manage:Space',
        'manage:Project',
        'manage:SavedChart',
        'manage:DeletedContent',
        'manage:ProjectHomepage',
        'view:AiAgentThread',
        'manage:AiAgentThread',
        'manage:ScheduledDeliveries',








        'manage:OrganizationMemberProfile',
        'manage:Group',
        'manage:InviteLink',
        'manage:GitIntegration',
        'manage:OrganizationWarehouseCredentials',
        'manage:Organization',
        'manage:OrganizationColorPalette',
        'view:Roadmap',
        'manage:Roadmap',
        'impersonate:User',





        'manage:PersonalAccessToken',
    ],
} as const;




const ROLE_HIERARCHY = [
    ProjectMemberRole.VIEWER,
    ProjectMemberRole.INTERACTIVE_VIEWER,
    ProjectMemberRole.EDITOR,
    ProjectMemberRole.DEVELOPER,
    ProjectMemberRole.ADMIN,
] as const;





export const PROJECT_ROLE_TO_SCOPES_MAP: Record<ProjectMemberRole, string[]> =
    (() => {
        const result = {} as Record<ProjectMemberRole, string[]>;

        for (const role of ROLE_HIERARCHY) {
            const roleIndex = ROLE_HIERARCHY.indexOf(role);
            const inheritedScopes = new Set<string>();


            for (let i = 0; i <= roleIndex; i += 1) {
                const currentRole = ROLE_HIERARCHY[i];
                BASE_ROLE_SCOPES[currentRole].forEach((scope) =>
                    inheritedScopes.add(scope),
                );
            }

            result[role] = Array.from(inheritedScopes);
        }

        return result;
    })();




export const getAllScopesForRole = (role: ProjectMemberRole): string[] => [
    ...PROJECT_ROLE_TO_SCOPES_MAP[role],
];







export const TRAINING_PROJECT_EXCLUDED_SCOPES: readonly string[] = [




    'manage:Project',
    'delete:Project',
    'delete:Project@self',
    'update:Project',
    'update:Project@self',
    'manage:CompileProject',
    'manage:DeployProject',
    'manage:DeployProject@self',
    'create:Job',
    'manage:Job',
    'manage:PreAggregation',


    'create:ScheduledDeliveries',
    'manage:ScheduledDeliveries',
    'manage:ScheduledDeliveries@self',
    'manage:GoogleSheets',


    'manage:DataAppDependency',
    'manage:ExternalConnection',
    'view:ExternalConnection',
    'manage:ExternalSource',
    'manage:GitIntegration',
    'manage:SourceCode',
    'view:SourceCode',
    'create:Project@preview',
    'create:DataApp@preview',
    'manage:DataApp@preview',



    'view:AiAgentThread',
    'manage:AiAgentThread',
    'view:AiAgentDocument',
    'manage:AiAgentDocument',
    'view:Analytics',
];







export const getTrainingProjectScopes = (): string[] =>
    getAllScopesForRole(ProjectMemberRole.ADMIN).filter(
        (scope) =>
            !isOrganizationOnlyScope(scope) &&
            !TRAINING_PROJECT_EXCLUDED_SCOPES.includes(scope),
    );













const TRAINING_PROJECT_VIEWER_EXTRA_SCOPES = ['view:DataApp', 'view:AiAgent'];

export const getTrainingProjectViewerScopes = (): string[] => [
    ...getAllScopesForRole(ProjectMemberRole.VIEWER).filter(
        (scope) =>
            !isOrganizationOnlyScope(scope) &&
            !TRAINING_PROJECT_EXCLUDED_SCOPES.includes(scope),
    ),
    ...TRAINING_PROJECT_VIEWER_EXTRA_SCOPES,
];




export const getNonEnterpriseScopesForRole = (
    role: ProjectMemberRole,
): string[] => {
    const enterpriseScopes = new Set([
        'view:MetricsTree',
        'manage:MetricsTree',
        'view:SpotlightTableConfig',
        'manage:SpotlightTableConfig',
        'view:AiAgent',
        'view:OrganizationAiAgent',
        'view:AiAgentDocument',
        'view:AiAgentThread',
        'create:AiAgentThread',
        'manage:AiAgent',
        'manage:OrganizationAiAgent',
        'manage:AiAgentDocument',
        'manage:AiAgentThread',
        'view:ContentAsCode',
        'create:ContentAsCode',
        'manage:ContentAsCode',
        'manage:ContentAsCode@self',
        'view:DataApp',
        'manage:DataApp',
        'manage:DataApp@space',
        'create:DataApp',
        'create:DataApp@preview',
        'manage:DataApp@preview',
        'view:DataApp@self',
        'manage:DataApp@self',
        'view:ExternalConnection',
        'manage:ExternalConnection',
        'view:OrganizationDesign',
        'manage:OrganizationDesign',
        'view:Roadmap',
        'manage:Roadmap',
        'manage:PersonalAccessToken',
        'manage:PreAggregation',
    ]);

    return PROJECT_ROLE_TO_SCOPES_MAP[role].filter(
        (scope) => !enterpriseScopes.has(scope),
    );
};

export const getSystemRoles = (): RoleWithScopes[] =>
    ROLE_HIERARCHY.map((role) => ({
        roleUuid: role,
        name: ProjectMemberRoleLabels[role],
        description: ProjectMemberRoleLabels[role],
        ownerType: 'system',
        level: 'project',
        scopes: getAllScopesForRole(role),
        organizationUuid: null,
        createdAt: null,
        updatedAt: null,
        createdBy: null,
    }));

export const isSystemRole = (roleUuid: string): roleUuid is ProjectMemberRole =>
    ROLE_HIERARCHY.includes(roleUuid as ProjectMemberRole);
