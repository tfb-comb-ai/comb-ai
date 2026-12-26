// @ts-nocheck
import { z } from 'zod';
import type { ApiSuccess } from '../../types/api/success';
import type { PullRequestProvider } from '../../types/gitIntegration';
import type { MetricQuery } from '../../types/metricQuery';
import type { QueryHistoryStatus } from '../../types/queryHistory';
import type { AiAgentDocumentStructuredSummary } from './documentTypes';
import {
    aiProjectContextTypedObjectRefSchema,
    projectContextEntryKinds,
    type AiProjectContextObjectRef,
} from './projectContext';
import type { AiAgentReviewClassifierEventType } from './requestTypes';

export type AiAgentReviewClassifierSubject = {
    type: 'turn_review';
    assistantPromptUuid: string;
    threadUuid: string;
    agentUuid: string;
    projectUuid: string;
    organizationUuid: string;
};

export type AiAgentInteractionSource = 'app' | 'slack';

export type AiAgentTurnSignalSourceRef =
    | {
          source: 'app';
          threadUuid: string;
          promptUuid: string;
          appUrl: string | null;
      }
    | {
          source: 'slack';
          channelId: string;
          threadTs: string | null;
          messageTs: string;
          slackPermalink: string | null;
      };

export type AiAgentTurnSignal =
    | 'normal_refinement'
    | 'implicit_correction'
    | 'explicit_dispute'
    | 'retry_after_failure'
    | 'output_shape_correction'
    | 'new_question'
    | 'acceptance_or_continuation'
    | 'product_capability_request'
    | 'human_intervention'
    | 'ambiguous';

export type AiAgentImplicitSignalSource =
    | 'next_user_correction'
    | 'next_user_dispute'
    | 'next_user_retry'
    | 'output_shape_correction'
    | 'tool_error'
    | 'assistant_no_answer'
    | 'product_capability_request'
    | 'human_intervention';

export type AiAgentReviewClassifierConfidence = 'low' | 'medium' | 'high';

export type AiAgentRootCause =
    | 'semantic_layer'
    | 'project_context'
    | 'agent_configuration'
    | 'product_capability'
    | 'runtime_reliability'
    | 'feedback_quality'
    | 'not_a_failure'
    | 'ambiguous';




export const HIDDEN_AI_AGENT_REVIEW_ROOT_CAUSES: readonly AiAgentRootCause[] = [
    'product_capability',
];

export const isHiddenAiAgentReviewRootCause = (
    rootCause: AiAgentRootCause | null,
): boolean =>
    rootCause !== null &&
    HIDDEN_AI_AGENT_REVIEW_ROOT_CAUSES.includes(rootCause);

export const getVisibleAiAgentReviewRootCauses = (
    rootCauses: AiAgentRootCause[],
): AiAgentRootCause[] =>
    rootCauses.filter(
        (rootCause) => !isHiddenAiAgentReviewRootCause(rootCause),
    );

export type AiAgentFixTarget =
    | 'semantic_yaml_patch'
    | 'project_context_rule'
    | 'agent_configuration_change'
    | 'dbt_modeling_ticket'
    | 'semantic_layer_ticket'
    | 'product_capability_ticket'
    | 'runtime_reliability_ticket'
    | 'feedback_needed'
    | 'no_action';

export type AiAgentConfigurationSetting =
    | 'instructions'
    | 'knowledge_documents'
    | 'data_access'
    | 'self_improvement'
    | 'sql_mode'
    | 'mcp_servers'
    | 'explore_tags'
    | 'space_access'
    | 'user_or_group_access'
    | 'unknown';

export type AiAgentAvailableCapability =
    | 'semantic_query'
    | 'chart_generation'
    | 'dashboard_generation'
    | 'data_value_search'
    | 'chart_data_access'
    | 'sql_runner'
    | 'context_improvement'
    | 'semantic_change_proposals'
    | 'content_editing'
    | 'mcp_tools';

export type AiAgentKnowledgeDocumentSnapshot = {
    uuid: string;
    name: string;
    updatedAt: string;
    summary: AiAgentDocumentStructuredSummary;
};

export type AiAgentMcpServerSnapshot = {
    name: string;
    enabledToolNames: string[];
};

export type AiAgentConfigSnapshot = {
    capturedAt: string;
    agentUpdatedAt: string | null;
    settings: AiAgentConfigurationSetting[];
    availableCapabilities: AiAgentAvailableCapability[];
    instructionHash: string | null;
    instructionSummary: string | null;
    knowledgeDocuments: AiAgentKnowledgeDocumentSnapshot[];
    mcpServers: AiAgentMcpServerSnapshot[];
};

const normalizeForHash = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value
            .map(normalizeForHash)
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    }

    if (value && typeof value === 'object') {
        return Object.keys(value)
            .sort()
            .reduce<Record<string, unknown>>((acc, key) => {
                const normalized = normalizeForHash(
                    (value as Record<string, unknown>)[key],
                );
                if (normalized !== undefined) {
                    acc[key] = normalized;
                }
                return acc;
            }, {});
    }

    return value;
};

const hashStringToBase36 = (
    input: string,
    modulus: number,
    base: number,
): string => {
    let hash = 0;
    for (let i = 0; i < input.length; i += 1) {
        hash = (hash * base + input.charCodeAt(i)) % modulus;
    }

    return hash.toString(36).padStart(8, '0');
};

const hashCanonicalJson = (input: string): string =>
    [
        hashStringToBase36(input, 2_147_483_647, 31),
        hashStringToBase36(input, 2_147_483_629, 37),
    ].join('');

export const getAiAgentConfigSnapshotHash = (
    snapshot: AiAgentConfigSnapshot,
): string => {
    const canonicalJson = JSON.stringify(normalizeForHash(snapshot));
    return `ai_agent_review_config_snapshot:${hashCanonicalJson(canonicalJson)}`;
};

export type AiAgentRuntimeContextSnapshot = {
    userUuid: string | null;
    canRunSql: boolean;
    canManageAgent: boolean;
};

export type AiAgentModelMetadata = {
    provider: string | null;
    model: string | null;
};

export type AiAgentEvidenceWindow = {
    userPromptUuid: string;
    explicitFeedbackUuid: string | null;
    nextUserPromptUuid: string | null;
    previousPromptUuids: string[];
};


export type AiAgentSemanticTargetRef =
    | { type: 'model'; modelName: string }
    | {
          type: 'explore';
          modelName: string;
          exploreName: string;
      }
    | {
          type: 'join';
          modelName: string;
          joinName: string;
          exploreName?: string;
      }
    | {
          type: 'dimension';
          modelName: string;
          dimensionName: string;
      }
    | {
          type: 'metric';
          modelName: string;
          metricName: string;
          dimensionName?: string;
      }
    | {
          type: 'additional_dimension';
          modelName: string;
          parentDimensionName: string;
          dimensionName: string;
      }
    | {
          type: 'required_filter';
          modelName: string;
          exploreName: string;
          fieldName: string;
      }
    | {
          type: 'ai_hint';
          modelName: string;
          targetType: 'model' | 'dimension' | 'metric';
          targetName: string;
      };

export type AiAgentTargetRef =
    | AiAgentSemanticTargetRef
    | { type: 'agent'; agentUuid: string }
    | { type: 'agent_config'; setting: AiAgentConfigurationSetting }
    | { type: 'product_capability'; capabilityKey: string }
    | { type: 'runtime'; key: string }


    | {
          type: 'content';
          chartUuid: string | null;
          dashboardUuid: string | null;
          tileUuid: string | null;
      };

export type AiAgentEvidenceExcerpt = {
    source:
        | 'user_prompt'
        | 'assistant_answer'
        | 'next_user_prompt'
        | 'conversation_context'
        | 'tool_call'
        | 'tool_result'
        | 'agent_config';
    text: string;
    redacted: boolean;
};

export type AiAgentRecommendationAction =
    | 'update_semantic_yaml'
    | 'update_agent_instructions'
    | 'add_knowledge_document'
    | 'enable_data_access'
    | 'enable_sql_mode'
    | 'enable_self_improvement'
    | 'configure_mcp_server'
    | 'adjust_explore_tags'
    | 'update_access'
    | 'route_to_product_work'
    | 'request_more_evidence'
    | 'no_action';

export type AiAgentRecommendation = {
    actionType: AiAgentRecommendationAction;
    title: string;
    rationale: string;
    targetRefs: AiAgentTargetRef[];
};

export type AiAgentReviewClassifierTurnSignal = {
    subject: AiAgentReviewClassifierSubject;
    interactionSource: AiAgentInteractionSource;
    sourceRef: AiAgentTurnSignalSourceRef;
    signal: AiAgentTurnSignal;
    implicitSignalSources: AiAgentImplicitSignalSource[];
    confidence: AiAgentReviewClassifierConfidence;
    promotedToFinding: boolean;
    promotionReason: string | null;
    toolEvidenceRefs: string[];
    runtimeContextSnapshot: AiAgentRuntimeContextSnapshot;
    modelMetadata: AiAgentModelMetadata;
};

export type AiAgentFindingReviewStatus =
    | 'unreviewed'
    | 'accepted'
    | 'rejected'
    | 'needs_more_evidence';

export type AiAgentReviewItemStatus =
    | 'triage'
    | 'open'
    | 'in_progress'
    | 'resolved'
    | 'dismissed'
    | 'duplicate';

export type AiAgentReviewItemDismissedReason =
    | 'not_actionable'
    | 'expected_behavior'
    | 'duplicate'
    | 'low_confidence'
    | 'other';




export type AiAgentReviewItemDedupCandidate = {
    key: string;
    title: string;
    status: AiAgentReviewItemStatus;
    dismissedReason: AiAgentReviewItemDismissedReason | null;
    primaryRootCause: AiAgentRootCause;
    objectSummary: string | null;
};




export const shouldReopenReviewItem = (
    status: AiAgentReviewItemStatus,
    dismissedReason: AiAgentReviewItemDismissedReason | null,
): boolean => {
    if (status === 'resolved') {
        return true;
    }
    if (status === 'dismissed') {
        return dismissedReason !== 'expected_behavior';
    }
    return false;
};

export type AiAgentReviewItemOwnerType =
    | 'semantic_layer_owner'
    | 'agent_admin'
    | 'product'
    | 'support'
    | 'unknown';

export type AiAgentReviewItemPrState = 'open' | 'merged' | 'closed';

export type AiAgentReviewItemWritebackStatus =
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed';

export type AiAgentReviewItemWritebackStrategy =
    | 'semantic_layer'
    | 'project_context';

export type AiAgentReviewItemWritebackBlockedReason =
    | 'reviews_disabled'
    | 'unsupported_root_cause'
    | 'missing_project'
    | 'missing_agent'
    | 'missing_project_context_entry'
    | 'project_context_disabled'
    | 'insufficient_source_code_access'
    | 'unsupported_source_control'
    | 'git_app_not_installed'
    | 'bitbucket_token_missing'
    | 'missing_writeback_config'
    | 'pull_request_open'
    | 'source_thread_writeback_exists'
    | 'terminal_state'
    | 'writeback_in_progress';

export type AiAgentReviewItemWritebackEligibility =
    | {
          eligible: true;
          provider: PullRequestProvider;
          strategy: AiAgentReviewItemWritebackStrategy;
          reason: null;
      }
    | {
          eligible: false;
          provider: PullRequestProvider | null;
          strategy: AiAgentReviewItemWritebackStrategy | null;
          reason: AiAgentReviewItemWritebackBlockedReason;
      };

export type AiAgentReviewRemediationStatus =
    | 'queued'
    | 'running'
    | 'pr_open'
    | 'preview_ready'
    | 'resolved'
    | 'failed';

export type AiAgentReviewRemediation = {
    uuid: string;
    fingerprint: string;
    organizationUuid: string;
    sourceFindingUuid: string | null;
    sourcePromptUuid: string | null;
    sourceThreadUuid: string | null;
    sourceProjectUuid: string;
    sourceAgentUuid: string;
    workThreadUuid: string | null;
    pullRequestUuid: string | null;
    linkedPrUrl: string | null;
    previewProjectUuid: string | null;
    previewAgentUuid: string | null;
    previewThreadUuid: string | null;
    status: AiAgentReviewRemediationStatus;
    errorMessage: string | null;
    retryPrompt: string | null;
    createdByUserUuid: string | null;
    resolvedByUserUuid: string | null;
    resolvedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
};

const aiAgentConfigurationSettingSchema = z.enum([
    'instructions',
    'knowledge_documents',
    'data_access',
    'self_improvement',
    'sql_mode',
    'mcp_servers',
    'explore_tags',
    'space_access',
    'user_or_group_access',
    'unknown',
]);

const aiAgentJudgeTargetRefSchema = z.object({
    type: z.enum([
        'model',
        'explore',
        'join',
        'dimension',
        'metric',
        'additional_dimension',
        'required_filter',
        'ai_hint',
        'agent',
        'agent_config',
        'product_capability',
        'runtime',
    ]),
    label: z.string(),
    modelName: z.string().nullable(),
    fieldName: z.string().nullable(),
    setting: aiAgentConfigurationSettingSchema.nullable(),
    key: z.string().nullable(),
});




export const aiAgentJudgeProjectContextEntrySchema = z
    .object({
        op: z.enum(['create', 'update']),
        id: z.string().min(1).nullable(),
        kind: z.enum(projectContextEntryKinds),
        content: z.string(),
        terms: z.array(z.string()),
        objects: z.array(aiProjectContextTypedObjectRefSchema),
    })
    .superRefine((entry, ctx) => {
        if (entry.op === 'update' && !entry.id) {
            ctx.addIssue({
                code: 'custom',
                message: 'id is required when op is update',
                path: ['id'],
            });
        }
    });




export const persistedAiAgentJudgeProjectContextEntrySchema = z.preprocess(
    (entry) => {
        if (
            typeof entry !== 'object' ||
            entry === null ||
            Array.isArray(entry)
        ) {
            return entry;
        }
        const candidate = entry as Record<string, unknown>;
        return z
            .array(aiProjectContextTypedObjectRefSchema)
            .safeParse(candidate.objects).success
            ? entry
            : { ...candidate, objects: [] };
    },
    aiAgentJudgeProjectContextEntrySchema,
);



export type AiAgentJudgeProjectContextEntry = {
    op: 'create' | 'update';
    id: string | null;
    kind: 'definition' | 'context';
    content: string;
    terms: string[];
    objects: AiProjectContextObjectRef[];
};


const NOT_A_FAILURE_SIGNALS: ReadonlySet<string> = new Set([
    'normal_refinement',
    'output_shape_correction',
    'new_question',
    'acceptance_or_continuation',
]);

const aiAgentReviewClassifierJudgeOutputBaseSchema = z.object({
    signal: z.enum([
        'normal_refinement',
        'implicit_correction',
        'explicit_dispute',
        'retry_after_failure',
        'output_shape_correction',
        'new_question',
        'acceptance_or_continuation',
        'product_capability_request',
        'human_intervention',
        'ambiguous',
    ]),
    implicitSignalSources: z.array(
        z.enum([
            'next_user_correction',
            'next_user_dispute',
            'next_user_retry',
            'output_shape_correction',
            'tool_error',
            'assistant_no_answer',
            'product_capability_request',
            'human_intervention',
        ]),
    ),
    confidence: z.enum(['low', 'medium', 'high']),
    promotedToFinding: z.boolean(),
    promotionReason: z.string().nullable(),
    matchedExistingItemKey: z.string().nullable(),
    primaryRootCause: z.enum([
        'semantic_layer',
        'project_context',
        'agent_configuration',
        'product_capability',
        'runtime_reliability',
        'feedback_quality',
        'not_a_failure',
        'ambiguous',
    ]),
    secondaryRootCauses: z.array(
        z.enum([
            'semantic_layer',
            'project_context',
            'agent_configuration',
            'product_capability',
            'runtime_reliability',
            'feedback_quality',
            'not_a_failure',
            'ambiguous',
        ]),
    ),
    subcategories: z.array(z.string()),
    fixTargets: z.array(
        z.enum([
            'semantic_yaml_patch',
            'project_context_rule',
            'agent_configuration_change',
            'dbt_modeling_ticket',
            'semantic_layer_ticket',
            'product_capability_ticket',
            'runtime_reliability_ticket',
            'feedback_needed',
            'no_action',
        ]),
    ),
    targetRefs: z.array(aiAgentJudgeTargetRefSchema),
    agentConfigurationSettings: z.array(aiAgentConfigurationSettingSchema),
    ownerType: z.enum([
        'semantic_layer_owner',
        'agent_admin',
        'product',
        'support',
        'unknown',
    ]),
    evidenceExcerpts: z.array(
        z.object({
            source: z.enum([
                'user_prompt',
                'assistant_answer',
                'next_user_prompt',
                'conversation_context',
                'tool_call',
                'tool_result',
                'agent_config',
            ]),
            text: z.string(),
            redacted: z.boolean(),
        }),
    ),
    recommendation: z
        .object({
            actionType: z.enum([
                'update_semantic_yaml',
                'update_agent_instructions',
                'add_knowledge_document',
                'enable_data_access',
                'enable_sql_mode',
                'enable_self_improvement',
                'configure_mcp_server',
                'adjust_explore_tags',
                'update_access',
                'route_to_product_work',
                'request_more_evidence',
                'no_action',
            ]),
            title: z.string(),
            rationale: z.string(),
            targetRefs: z.array(aiAgentJudgeTargetRefSchema),
        })
        .nullable(),
    reviewItem: z.object({
        title: z.string(),
        description: z.string(),
    }),
});

const judgeOutputRefinement = (
    output: {
        promotedToFinding: boolean;
        primaryRootCause: string;
        signal: string;
        recommendation: { actionType: string } | null;
    },
    ctx: z.RefinementCtx,
): void => {
    if (
        output.promotedToFinding &&
        output.primaryRootCause === 'not_a_failure'
    ) {
        ctx.addIssue({
            code: 'custom',
            message:
                'promotedToFinding must be false when primaryRootCause is not_a_failure',
            path: ['promotedToFinding'],
        });
    }
    if (output.promotedToFinding && NOT_A_FAILURE_SIGNALS.has(output.signal)) {
        ctx.addIssue({
            code: 'custom',
            message: `promotedToFinding must be false when signal is ${output.signal}; promoted findings need a failure signal`,
            path: ['signal'],
        });
    }
    if (
        output.promotedToFinding &&
        output.recommendation?.actionType === 'no_action'
    ) {
        ctx.addIssue({
            code: 'custom',
            message:
                'promoted findings must carry an actionable recommendation, not no_action',
            path: ['recommendation', 'actionType'],
        });
    }
};





export const aiAgentReviewClassifierJudgeCallOutputSchema =
    aiAgentReviewClassifierJudgeOutputBaseSchema.superRefine(
        judgeOutputRefinement,
    );


export const aiAgentReviewClassifierJudgeProjectContextCallSchema = z.object({
    projectContextEntry: aiAgentJudgeProjectContextEntrySchema.nullable(),
});



export const aiAgentReviewClassifierJudgeOutputSchema =
    aiAgentReviewClassifierJudgeOutputBaseSchema
        .extend({
            projectContextEntry:
                aiAgentJudgeProjectContextEntrySchema.nullable(),
        })
        .superRefine(judgeOutputRefinement);

export type AiAgentReviewClassifierJudgeOutput = z.infer<
    typeof aiAgentReviewClassifierJudgeOutputSchema
>;

export type AiAgentReviewItem = {
    uuid: string;
    fingerprint: string;
    source: AiAgentReviewItemSource;
    organizationUuid: string;
    projectUuid: string | null;
    agentUuid: string | null;
    title: string;
    description: string;
    primaryRootCause: AiAgentRootCause;
    priority: AiAgentReviewItemPriority;


    targetRefs: AiAgentTargetRef[];
    status: AiAgentReviewItemStatus;
    dismissedReason: AiAgentReviewItemDismissedReason | null;
    ownerType: AiAgentReviewItemOwnerType;
    assignedToUserUuid: string | null;
    firstSeenAt: Date;
    lastSeenAt: Date;
    findingCount: number;
    statusUpdatedAt: Date;
    statusUpdatedByUserUuid: string | null;
    linkedIssueUrl: string | null;
    linkedJiraIssueUrl?: string | null;
    linkedPrUrl: string | null;
    prState: AiAgentReviewItemPrState | null;
    prWritebackStatus: AiAgentReviewItemWritebackStatus | null;
    prWritebackMessage: string | null;

    boardPosition: number | null;
    createdByUserUuid: string | null;
    createdAt: Date;
    updatedAt: Date;
};

export type AiAgentReviewItemSource = 'ai_finding' | 'manual' | 'memory';

export type AiAgentReviewItemPriority =
    | 'urgent'
    | 'high'
    | 'medium'
    | 'low'
    | 'none';

export type AiAgentReviewItemSummary = AiAgentReviewItem & {
    projectContextEntry: AiAgentJudgeProjectContextEntry | null;
    sourceMemory: { uuid: string; slug: string } | null;
    nominationReason: string | null;
    nominator: { name: string | null; email: string | null } | null;




    writebackEligible: boolean;
    writebackEligibility: AiAgentReviewItemWritebackEligibility;
    remediation: AiAgentReviewRemediation | null;
    latestFinding: {
        uuid: string;
        promptUuid: string;
        threadUuid: string;
        projectUuid: string;
        agentUuid: string;
        subcategories: string[];
        fixTargets: AiAgentFixTarget[];
        targetRefs: AiAgentTargetRef[];
        evidenceExcerpts: AiAgentEvidenceExcerpt[];
        recommendation: AiAgentRecommendation | null;
        projectContextEntry: AiAgentJudgeProjectContextEntry | null;
        createdAt: Date;
    } | null;
};

export const getReviewItemProjectContextEntry = (
    item: AiAgentReviewItemSummary,
): AiAgentJudgeProjectContextEntry | null =>
    item.source === 'memory'
        ? item.projectContextEntry
        : (item.latestFinding?.projectContextEntry ?? null);

export type ApiAiAgentReviewItemsResponse = ApiSuccess<
    AiAgentReviewItemSummary[]
>;

export type UpdateAiAgentReviewItemStatus = {
    status: AiAgentReviewItemStatus;
    dismissedReason: AiAgentReviewItemDismissedReason | null;


    boardPosition?: number | null;
};

export type UpdateAiAgentReviewItemAssignee = {
    assignedToUserUuid: string | null;
};

export type CreateAiAgentReviewItem = {
    title: string;
    description: string | null;
    projectUuid: string;
    agentUuid: string | null;
    assignedToUserUuid: string | null;
    primaryRootCause: AiAgentRootCause | null;
    priority: AiAgentReviewItemPriority;

    targetRefs: AiAgentTargetRef[];
};

export type UpdateAiAgentReviewItemPriority = {
    priority: AiAgentReviewItemPriority;
};

export type CreateAiAgentReviewItemComment = {
    body: string;
};



export type ReorderAiAgentReviewItems = {
    orderedFingerprints: string[];
};

export type ApiAiAgentReviewItemResponse = ApiSuccess<AiAgentReviewItemSummary>;

export type PromoteAiAgentMemory = { reason?: string };

export type ApiPromoteAiAgentMemoryResponse = ApiSuccess<
    Pick<AiAgentReviewItemSummary, 'uuid' | 'fingerprint' | 'status'>
>;






export type AiAgentReviewItemWritebackPreview =
    | {
          available: true;
          fileName: string;
          before: string;
          after: string;
          op: 'create' | 'update';
          entryId: string;

          upgradesFileToV2: boolean;
      }
    | { available: false };

export type ApiAiAgentReviewItemWritebackPreviewResponse =
    ApiSuccess<AiAgentReviewItemWritebackPreview>;

export type AiAgentReviewItemPrDiffFile = {
    path: string;
    status: string;
    additions: number;
    deletions: number;
    before: string;
    after: string;
};

export type AiAgentReviewItemPrDiff = {
    prUrl: string;
    files: AiAgentReviewItemPrDiffFile[];
    totalAdditions: number;
    totalDeletions: number;
    truncated: boolean;
};

export type ApiAiAgentReviewItemPrDiffResponse =
    ApiSuccess<AiAgentReviewItemPrDiff>;

export type AiAgentReviewRemediationEventDetail =
    | {
          eventType: 'finding_opened';
          payload: {
              excerpt: string | null;
              sourceThreadUuid: string | null;
              sourcePromptUuid: string | null;
          };
      }
    | {
          eventType: 'writeback_completed';
          payload: {
              files: string[];
              additions: number | null;
              deletions: number | null;
          };
      }
    | {
          eventType: 'pr_opened';
          payload: { prUrl: string; prNumber: number | null };
      }
    | {
          eventType: 'pr_updated';
          payload: { prUrl: string | null };
      }
    | { eventType: 'preview_compiled'; payload: { previewProjectUuid: string } }
    | {
          eventType: 'verification_completed';
          payload: { previewThreadUuid: string };
      }
    | { eventType: 'pr_merged'; payload: { prUrl: string } }
    | { eventType: 'pr_closed'; payload: { prUrl: string } }
    | { eventType: 'resolved'; payload: Record<string, never> }
    | { eventType: 'failed'; payload: { errorMessage: string | null } };

export type AiAgentReviewRemediationEventType =
    AiAgentReviewRemediationEventDetail['eventType'];

export type AiAgentReviewRemediationEvent = {
    uuid: string;
    remediationUuid: string | null;
    occurredAt: Date;
    createdByUserUuid: string | null;
} & AiAgentReviewRemediationEventDetail;

export type AiAgentReviewItemEventDetail =
    | { eventType: 'created'; payload: { rootCause: AiAgentRootCause | null } }
    | {
          eventType: 'status_changed';
          payload: {
              from: AiAgentReviewItemStatus | null;
              to: AiAgentReviewItemStatus;
              dismissedReason: AiAgentReviewItemDismissedReason | null;
          };
      }
    | {
          eventType: 'assignee_changed';
          payload: {
              fromUserUuid: string | null;
              toUserUuid: string | null;
          };
      }
    | {
          eventType: 'recurred';
          payload: { threadUuid: string; promptUuid: string };
      }
    | {
          eventType: 'priority_changed';
          payload: {
              from: AiAgentReviewItemPriority;
              to: AiAgentReviewItemPriority;
          };
      }
    | { eventType: 'comment_added'; payload: { body: string } };

export type AiAgentReviewItemEventType =
    AiAgentReviewItemEventDetail['eventType'];

export type AiAgentReviewItemEvent = {
    uuid: string;
    fingerprint: string;
    occurredAt: Date;
    createdByUserUuid: string | null;
} & AiAgentReviewItemEventDetail;


export type AiAgentReviewActivityEvent =
    | ({ kind: 'remediation' } & AiAgentReviewRemediationEvent)
    | ({ kind: 'issue' } & AiAgentReviewItemEvent);





export type AiAgentReviewRemediationLiveState =
    | 'writeback'
    | 'compiling'
    | 'verifying';

export type AiAgentReviewItemActivity = {
    events: AiAgentReviewActivityEvent[];
    liveState: AiAgentReviewRemediationLiveState | null;

    liveMessage: string | null;





    verdictStale: boolean;
};

export type ApiAiAgentReviewItemActivityResponse =
    ApiSuccess<AiAgentReviewItemActivity>;

export type AiAgentReviewSignalSummary = {
    uuid: string;
    runUuid: string;
    promptUuid: string;
    threadUuid: string;
    projectUuid: string;
    agentUuid: string;
    signal: AiAgentTurnSignal;
    implicitSignalSources: AiAgentImplicitSignalSource[];
    confidence: AiAgentReviewClassifierConfidence;
    promotedToFinding: boolean;
    promotionReason: string | null;
    createdAt: Date;
    runScope: AiAgentReviewClassifierRunScope;
    prompt: string;
    responsePreview: string | null;
    errorMessage: string | null;
    finding: {
        uuid: string;
        reviewItemUuid: string | null;
        primaryRootCause: AiAgentRootCause;
        subcategories: string[];
        fixTargets: AiAgentFixTarget[];
        evidenceExcerpts: AiAgentEvidenceExcerpt[];
        recommendation: AiAgentRecommendation | null;
    } | null;
};

export type ApiAiAgentReviewSignalsResponse = ApiSuccess<
    AiAgentReviewSignalSummary[]
>;

export type AiAgentReviewReplayCaptureRequest = {
    signalUuids: string[];
};

export type AiAgentReviewReplayCaptureEntry = {
    signalUuid: string;
    promptUuid: string | null;
    threadUuid: string | null;
    captureError: string | null;



    input: unknown;
};

export type ApiAiAgentReviewReplayCaptureResponse = ApiSuccess<
    AiAgentReviewReplayCaptureEntry[]
>;

export type AiAgentReviewClassifierRunStatus =
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed';

export type AiAgentReviewClassifierRunScope =
    | {
          type: 'backfill';
          startedAt: string;
          endedAt: string;
          projectUuid?: string;
          agentUuid?: string;
          dryRun?: boolean;
      }
    | {
          type: 'live_event';
          eventType: AiAgentReviewClassifierEventType;
          promptUuid: string;
          threadUuid: string;
          projectUuid: string;
          agentUuid: string;
      }
    | {
          type: 'manual';
          requestedByUserUuid: string;
          filters: Record<string, unknown>;
      };

export type AiAgentReviewClassifierRun = {
    uuid: string;
    organizationUuid: string;
    status: AiAgentReviewClassifierRunStatus;
    reviewAgentVersion: string;
    judgePromptHash: string;
    agentConfigSnapshotHash: string | null;
    agentConfigSnapshot: AiAgentConfigSnapshot | null;
    agentConfigSnapshotAgentUpdatedAt: Date | null;
    runScope: AiAgentReviewClassifierRunScope;
    totalTurns: number;
    processedTurns: number;
    signalCount: number;
    findingCount: number;
    reviewItemCount: number;
    errorMessage: string | null;
    completedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
};

export type AiAgentReviewClassifierTurnSnapshot = {
    promptUuid: string;
    userPrompt: string;
    assistantResponse: string | null;
    errorMessage: string | null;
    createdAt: Date;
    respondedAt: Date | null;
};

export type AiAgentReviewClassifierContextTurn =
    AiAgentReviewClassifierTurnSnapshot & {
        relation: 'previous' | 'next' | 'referenced';
    };

export type AiAgentReviewClassifierTurnCandidate = {
    subject: AiAgentReviewClassifierSubject;
    interactionSource: AiAgentInteractionSource;
    sourceRef: AiAgentTurnSignalSourceRef;
    targetTurn: AiAgentReviewClassifierTurnSnapshot;
    contextTurns: AiAgentReviewClassifierContextTurn[];
    userPrompt: string;
    assistantResponse: string | null;
    errorMessage: string | null;
    humanScore: number | null;
    humanFeedback: string | null;
    createdAt: Date;
    respondedAt: Date | null;
    nextUserPromptUuid: string | null;
    nextUserPrompt: string | null;
    modelMetadata: AiAgentModelMetadata;
    tokenUsageTotal: number | null;
    queryHistory: AiAgentReviewClassifierQueryHistorySummary[];
    supportingEvidence: AiAgentReviewClassifierSupportingEvidence[];
    toolOutcomes: AiAgentReviewClassifierToolOutcome[];
    pendingApprovalTimeout: boolean;
};




export type AiAgentReviewClassifierToolOutcome = {
    toolCallId: string;
    toolName: string;


    status: 'success' | 'error' | 'unknown';
};

export type AiAgentReviewClassifierQueryHistorySummary = {
    queryUuid: string;
    status: QueryHistoryStatus;
    error: string | null;
    createdAt: Date;
    totalRowCount: number | null;
    warehouseExecutionTimeMs: number | null;
    metricQuery: Pick<
        MetricQuery,
        'exploreName' | 'dimensions' | 'metrics' | 'filters' | 'sorts'
    >;
};

export type AiAgentReviewClassifierSupportingEvidence = {
    source: 'tool_trace';
    toolCallId: string;
    toolName: string;
    parentToolCallId: string | null;
    createdAt: Date;
    relevanceScore: number;
    toolArgsPreview: string | null;
    resultPreview: string | null;
};

export type AiAgentReviewClassifierSignalFinding = {
    primaryRootCause: AiAgentRootCause;
    secondaryRootCauses: AiAgentRootCause[];
    subcategories: string[];
    fixTargets: AiAgentFixTarget[];
    targetRefs: AiAgentTargetRef[];
    evidenceExcerpts: AiAgentEvidenceExcerpt[];
    recommendation: AiAgentRecommendation | null;
    projectContextEntry: AiAgentJudgeProjectContextEntry | null;
    reviewItem: {
        fingerprint: string;
        title: string;
        description: string;
        ownerType: AiAgentReviewItemOwnerType;
    };
};

export type AiAgentReviewItemFingerprintInput = {
    organizationUuid: string;
    projectUuid: string | null;
    agentUuid: string | null;
    threadUuid?: string | null;
    primaryRootCause: AiAgentRootCause;
    subcategories: string[];
    fixTargets: AiAgentFixTarget[];
    targetRefs: AiAgentTargetRef[];
    agentConfigurationSettings: AiAgentConfigurationSetting[];
    capabilityKey: string | null;
};

type AiAgentReviewItemFingerprintScope =
    | {
          type: 'organization';
          organizationUuid: string;
      }
    | {
          type: 'project';
          organizationUuid: string;
          projectUuid: string;
      }
    | {
          type: 'agent';
          organizationUuid: string;
          agentUuid: string;
      };

const requireScopeValue = (
    value: string | null,
    field: 'projectUuid' | 'agentUuid',
    rootCause: AiAgentRootCause,
): string => {
    if (!value) {
        throw new Error(`${field} is required for ${rootCause} fingerprints`);
    }
    return value;
};

export const getAiAgentReviewItemFingerprintScope = (
    input: Pick<
        AiAgentReviewItemFingerprintInput,
        'organizationUuid' | 'projectUuid' | 'agentUuid' | 'primaryRootCause'
    >,
): AiAgentReviewItemFingerprintScope => {
    switch (input.primaryRootCause) {
        case 'semantic_layer':
        case 'project_context':
            return {
                type: 'project',
                organizationUuid: input.organizationUuid,
                projectUuid: requireScopeValue(
                    input.projectUuid,
                    'projectUuid',
                    input.primaryRootCause,
                ),
            };
        case 'agent_configuration':
            return {
                type: 'agent',
                organizationUuid: input.organizationUuid,
                agentUuid: requireScopeValue(
                    input.agentUuid,
                    'agentUuid',
                    input.primaryRootCause,
                ),
            };
        default:
            return input.projectUuid
                ? {
                      type: 'project',
                      organizationUuid: input.organizationUuid,
                      projectUuid: input.projectUuid,
                  }
                : {
                      type: 'organization',
                      organizationUuid: input.organizationUuid,
                  };
    }
};


const MODE_A_INCIDENT_ROOT_CAUSES = new Set<AiAgentRootCause>([
    'runtime_reliability',
]);




const MODE_B_OBJECT_ROOT_CAUSES = new Set<AiAgentRootCause>([
    'semantic_layer',
    'project_context',
]);





const FIELD_LEVEL_REF_TYPES = new Set<AiAgentTargetRef['type']>([
    'metric',
    'dimension',
    'additional_dimension',
    'required_filter',
    'ai_hint',
]);




const stripModelPrefix = (name: string, modelName: string): string =>
    name.startsWith(`${modelName}_`) ? name.slice(modelName.length + 1) : name;

const getRefLeafName = (ref: AiAgentTargetRef): string | null => {
    switch (ref.type) {
        case 'metric':
            return stripModelPrefix(ref.metricName, ref.modelName);
        case 'dimension':
        case 'additional_dimension':
            return stripModelPrefix(ref.dimensionName, ref.modelName);
        case 'required_filter':
            return stripModelPrefix(ref.fieldName, ref.modelName);
        case 'ai_hint':
            return ref.targetName;
        case 'explore':
            return ref.exploreName;
        case 'join':
            return ref.joinName;
        case 'model':
            return ref.modelName;
        default:
            return null;
    }
};






const getNormalizedObjectKey = (
    input: AiAgentReviewItemFingerprintInput,
): string => {
    const primaryRef =
        input.targetRefs.find((ref) => FIELD_LEVEL_REF_TYPES.has(ref.type)) ??
        input.targetRefs[0];
    const leaf = primaryRef ? getRefLeafName(primaryRef) : null;
    return leaf ? leaf.trim().toLowerCase() : '';
};

const getAiAgentReviewItemFingerprintPayload = (
    input: AiAgentReviewItemFingerprintInput,
): unknown => {



    if (
        MODE_A_INCIDENT_ROOT_CAUSES.has(input.primaryRootCause) &&
        input.threadUuid
    ) {
        return {
            kind: 'incident',
            threadUuid: input.threadUuid,
            primaryRootCause: input.primaryRootCause,
        };
    }



    if (MODE_B_OBJECT_ROOT_CAUSES.has(input.primaryRootCause)) {
        return {
            kind: 'object',
            scope: getAiAgentReviewItemFingerprintScope(input),
            primaryRootCause: input.primaryRootCause,
            normalizedObject: getNormalizedObjectKey(input),
        };
    }

    return {
        kind: 'scope',
        scope: getAiAgentReviewItemFingerprintScope(input),
        primaryRootCause: input.primaryRootCause,
        subcategories: input.subcategories,
        fixTargets: input.fixTargets,
        targetRefs: input.targetRefs,
        agentConfigurationSettings: input.agentConfigurationSettings,
        capabilityKey: input.capabilityKey,
    };
};

export const getAiAgentReviewItemFingerprint = (
    input: AiAgentReviewItemFingerprintInput,
): string => {
    const canonicalJson = JSON.stringify(
        normalizeForHash(getAiAgentReviewItemFingerprintPayload(input)),
    );

    return `ai_agent_review_item:${hashCanonicalJson(canonicalJson)}`;
};
