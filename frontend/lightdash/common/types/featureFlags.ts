// @ts-nocheck






export enum FeatureFlags {

    Documents = 'documents',

    AnalyticsProject = 'analytics-project',

    UserGroupsEnabled = 'user-groups-enabled',




    EnableTimezoneSupport = 'enable-timezone-support',






    CalculateSeriesColor = 'calculate-series-color',




    ShowExecutionTime = 'show-execution-time',




    AiCustomViz = 'ai-custom-viz',




    EditYamlInUi = 'edit-yaml-in-ui',








    ScheduledDeliveryPerOrgQueue = 'scheduled-delivery-per-org-queue',





    UserImpersonation = 'user-impersonation',




    CustomGroupBins = 'custom-group-bins',




    ChangeChartExplore = 'change-chart-explore',







    DashboardTabsInMemory = 'dashboard-tabs-in-memory',






    MetricDashboardFilters = 'metric-dashboard-filters',






    EnableDataApps = 'enable-data-apps',

    EnableLearn = 'enable-learn',






    EnableDataAppCustomDependencies = 'enable-data-app-custom-dependencies',







    EnableDataAppAnalysis = 'enable-data-app-analysis',








    DataAppAgentCostOptimizations = 'data-app-agent-cost-optimizations',




    AiAutopilot = 'ai-autopilot',





    AiDeepResearch = 'ai-deep-research',






    HexbinMap = 'hexbin-map',







    SsoOrganizationSettings = 'sso-organization-settings',







    ResultsCacheEnabled = 'results-cache-enabled',





    OrganizationTrialWarning = 'organization-trial-warning',






    OrganizationTrialBlock = 'organization-trial-block',






    AiReviewReplayCapture = 'ai-review-replay-capture',









    AiPreviewDeploySetup = 'ai-preview-deploy-setup',







    AiSlackSystemAgentFallback = 'ai-slack-system-agent-fallback',






    ProLimits = 'pro-limits',










    MultiDbtSources = 'multi-dbt-sources',












    CodingAgent = 'ai-coding-agent',





    CodingAgentOnboarding = 'coding-agent-onboarding',










    AiMcpGithubPat = 'ai-mcp-github-pat',











    NewOnboarding = 'new-onboarding',









    EmailWhitelabel = 'email-whitelabel',






    AiFilterExpressions = 'ai-filter-expressions',




    MergeQueries = 'merge-queries',









    ComposeSqlRunner = 'compose-sql-runner',








    MultiSourceQuery = 'multi-source-query',






    QueryHistory = 'query-history',





    AiThreadRetention = 'ai-thread-retention',








    ExternalSources = 'external-sources',





    AiDisableThreadDeletion = 'ai-disable-thread-deletion',








    ChartTypeRegistry = 'chart-type-registry',






    DashboardCustomMetrics = 'dashboard-custom-metrics',




    InDashboardChartEditor = 'in-dashboard-chart-editor',






    AiAgentBattleMode = 'ai-agent-battle-mode',




    AiAgentFastDecisions = 'ai-agent-fast-decisions',
}

export type FeatureFlag = {
    id: string;
    enabled: boolean;
};

export function isFeatureFlags(value: string): value is FeatureFlags {
    return Object.values(FeatureFlags).includes(value as FeatureFlags);
}
