// @ts-nocheck
import { z } from 'zod';
import { makeBuiltInToolResultGuard } from './builtInToolResultGuard';

export const AI_WRITEBACK_PENDING_GRACE_MS = 5 * 60 * 1000;

export const TOOL_EDIT_DBT_PROJECT_DESCRIPTION = [
    'Open or update a pull request that modifies the connected semantic layer (dbt or native Lightdash YAML).',
    'Use this tool ONLY when the user asks to CHANGE something in the underlying repo — e.g. add or rename a metric, edit a dimension definition, modify a dbt model, update YAML metadata.',
    'Do NOT use this tool for read-only questions, querying data, exploring fields, or for changes that can be made inside Lightdash (use editContent for those).',
    'When a project has more than one dbt source, the prompt must name the source or its owner/repo verbatim, or you will be asked to choose one.',
    'This tool applies the change on your behalf: it runs in an isolated sandbox, edits the repo, validates the semantic layer, and opens a pull request — but the call returns immediately once the run has started, before any of that finishes (status: "pending"). Give a brief acknowledgement that you have started the change, then end your turn. Do not wait for it or call this tool again to check on it.',
    'A single conversation can open several pull requests: follow-up edits continue the most recent one, prUrl targets a specific existing one, and startNewPullRequest opens a fresh one for an unrelated change.',
].join(' ');

export const toolEditDbtProjectArgsSchema = z.object({
    prompt: z
        .string()
        .describe(
            'A focused, self-contained natural-language instruction describing exactly which files in the connected project to change and how. The change is applied in a fresh sandbox that does not see this conversation, so include every detail it needs (model name, file path hints, the literal change to make). When the project has multiple dbt sources, include the source name or owner/repo verbatim. Do not include preamble or pleasantries.',
        ),
    prUrl: z
        .string()
        .nullable()
        .describe(
            "To UPDATE a specific existing pull request instead of opening a new one, put its full URL here (e.g. 'https://github.com/owner/repo/pull/123'). The PR must belong to this project's own connected repository. Use this both for a PR the user pasted AND to target one of several pull requests this conversation has already opened (get the URL from listWorkstreams or a previous editDbtProject result). Otherwise pass null.",
        ),
    startNewPullRequest: z
        .boolean()
        .nullable()
        .describe(
            "Set true to open a brand-new pull request even when this conversation already has one open against this project's connected repository — use it when the user asks for a SEPARATE, unrelated change rather than a follow-up to existing work. Leave null (the default) to continue the most recent pull request. Ignored when prUrl is set.",
        ),
});

export const toolEditDbtProjectOutputSchema = z.object({
    result: z.string(),
    metadata: z.discriminatedUnion('status', [
        z.object({
            status: z.literal('pending'),
            aiWritebackRunUuid: z.string(),
        }),
        z.object({
            status: z.literal('success'),
            prUrl: z.string().nullable(),



            prAction: z.enum(['opened', 'updated']).nullish(),





            commitSha: z.string().nullish(),


            additions: z.number().nullish(),
            deletions: z.number().nullish(),




            previewUrl: z.string().nullish(),




            steps: z
                .array(
                    z.object({
                        kind: z.enum([
                            'read',
                            'edit',
                            'search',
                            'compile',
                            'stage',
                        ]),
                        label: z.string(),
                    }),
                )
                .nullish(),
            needsDbtSourceSelection: z.boolean().nullish(),
            dbtSourceOptions: z
                .array(
                    z.object({
                        projectDbtSourceUuid: z.string(),
                        name: z.string(),
                        isPrimary: z.boolean(),
                        repository: z.string().nullable(),
                        branch: z.string().nullable(),
                        projectSubPath: z.string().nullable(),
                    }),
                )
                .nullish(),
        }),
        z.object({
            status: z.literal('error'),




            errorCode: z
                .enum([
                    'github_not_installed',
                    'gitlab_not_installed',
                    'bitbucket_token_missing',
                    'unsupported_source_control',
                    'pull_request_not_open',
                    'git_write_permission',
                    'unknown',
                ])
                .nullish(),
        }),
    ]),
});

export type ToolEditDbtProjectArgs = z.infer<
    typeof toolEditDbtProjectArgsSchema
>;

export type ToolEditDbtProjectOutput = z.infer<
    typeof toolEditDbtProjectOutputSchema
>;

export const isToolEditDbtProjectResult = makeBuiltInToolResultGuard(
    'editDbtProject',
    toolEditDbtProjectOutputSchema.shape.metadata,
);
