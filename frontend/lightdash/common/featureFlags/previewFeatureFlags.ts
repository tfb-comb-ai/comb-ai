// @ts-nocheck
import { CommercialFeatureFlags } from '../ee/commercialFeatureFlags';
import { FeatureFlags } from '../types/featureFlags';






const PREVIEW_EXCLUDED_FEATURE_FLAGS: ReadonlySet<string> = new Set<string>([

    FeatureFlags.Documents,

    FeatureFlags.OrganizationTrialBlock,
    FeatureFlags.OrganizationTrialWarning,

    FeatureFlags.CalculateSeriesColor,

    FeatureFlags.ScheduledDeliveryPerOrgQueue,


    FeatureFlags.NewOnboarding,

    FeatureFlags.AiPreviewDeploySetup,

    FeatureFlags.SsoOrganizationSettings,
    FeatureFlags.AiReviewReplayCapture,

    FeatureFlags.AiMcpGithubPat,




    FeatureFlags.InDashboardChartEditor,
    FeatureFlags.DashboardCustomMetrics,


    CommercialFeatureFlags.AiCopilot,


    CommercialFeatureFlags.PatScopeAuthoritative,
    FeatureFlags.ResultsCacheEnabled,
    FeatureFlags.EnableTimezoneSupport,



    FeatureFlags.DataAppAgentCostOptimizations,
]);

export const ALL_FEATURE_FLAG_IDS: readonly string[] = [
    ...Object.values(FeatureFlags),
    ...Object.values(CommercialFeatureFlags),
].sort();

const KNOWN_FEATURE_FLAG_IDS: ReadonlySet<string> = new Set(
    ALL_FEATURE_FLAG_IDS,
);

export const isKnownFeatureFlagId = (flagId: string): boolean =>
    KNOWN_FEATURE_FLAG_IDS.has(flagId);


export const PREVIEW_ENABLED_FEATURE_FLAGS: ReadonlySet<string> = new Set(
    ALL_FEATURE_FLAG_IDS.filter(
        (flagId) => !PREVIEW_EXCLUDED_FEATURE_FLAGS.has(flagId),
    ),
);
