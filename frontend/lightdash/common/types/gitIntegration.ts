// @ts-nocheck
import type {
    AiAgentReviewItemStatus,
    AiAgentRootCause,
} from '../ee/AiAgent/aiAgentReviewClassifierTypes';
import { type KnexPaginatedData } from './knex-paginate';

export type GitIntegrationConfiguration = {
    enabled: boolean;
    installationId?: string;
};

export type PullRequestCreated = {
    prTitle: string;
    prUrl: string;
};

export type PullRequestReviewContext = {
    reviewItemUuid: string;
    reviewItemFingerprint: string;
    reviewTitle: string;
    reviewStatus: AiAgentReviewItemStatus;
    primaryRootCause: AiAgentRootCause;
    sourceFindingUuid: string | null;
    sourceThreadUuid: string | null;
    sourceProjectUuid: string;
    sourceAgentUuid: string;
};

export enum PullRequestProvider {
    GITHUB = 'github',
    GITLAB = 'gitlab',
    BITBUCKET = 'bitbucket',
}

export enum PullRequestSource {
    CUSTOM_METRIC = 'custom_metric',
    CUSTOM_DIMENSION = 'custom_dimension',
    SQL_RUNNER = 'sql_runner',
    SOURCE_EDITOR = 'source_editor',
    AI_AGENT = 'ai_agent',
    CONTENT_AS_CODE = 'content_as_code',
}

export enum PullRequestState {
    OPEN = 'open',
    CLOSED = 'closed',
    MERGED = 'merged',
}






export type PullRequest = {
    pullRequestUuid: string;
    organizationUuid: string;
    projectUuid: string;
    createdByUserUuid: string | null;
    provider: PullRequestProvider;
    source: PullRequestSource;
    owner: string;
    repo: string;
    prNumber: number;
    prUrl: string;





    summary: string | null;





    aiThreadUuid: string | null;




    aiAgentUuid: string | null;




    reviewContext: PullRequestReviewContext | null;
    createdAt: Date;
};






export type PullRequestWithStatus = PullRequest & {
    title: string | null;
    state: PullRequestState | null;
};





export type GithubUserCredential = {
    githubLogin: string;
    createdAt: Date;
};

export type ApiGithubUserCredentialResponse = {
    status: 'ok';
    results: GithubUserCredential | null;
};















export type AiWritebackAttribution =
    | { mode: 'personal'; githubLogin: string }
    | { mode: 'org'; canLink: boolean };

export type ApiGitFileContent = {
    content: string;
    sha: string;
    filePath: string;
};

export type GitRepo = {
    name: string;
    fullName: string;
    ownerLogin: string;
    defaultBranch: string;


    provider?: 'github' | 'gitlab';




    writable?: boolean;
};

export type GitFileEntry = {
    name: string;
    path: string;
    type: 'file' | 'dir';
    size: number;
    sha: string;
};

export type GitBranch = {
    name: string;

    isProtected: boolean;
};


export type GitFileOrDirectory =
    | { type: 'directory'; entries: GitFileEntry[] }
    | { type: 'file'; content: string; sha: string; path: string };

export type ApiGitBranchesResponse = { status: 'ok'; results: GitBranch[] };
export type ApiGitFileOrDirectoryResponse = {
    status: 'ok';
    results: GitFileOrDirectory;
};
export type ApiGitFileSavedResponse = {
    status: 'ok';
    results: { sha: string; path: string };
};
export type ApiGitFileDeletedResponse = {
    status: 'ok';
    results: { deleted: true };
};


export type CreateGitBranchRequest = {
    name: string;
    sourceBranch: string;
};


export type ApiGitBranchCreatedResponse = {
    status: 'ok';
    results: GitBranch;
};


export type CreateGitPullRequestRequest = {
    title: string;
    description: string;
};


export type ApiGitPullRequestCreatedResponse = {
    status: 'ok';
    results: PullRequestCreated;
};



export type ApiPullRequestsResponse = {
    status: 'ok';
    results: KnexPaginatedData<PullRequestWithStatus[]>;
};







export type PullRequestPreview = {
    previewUrl: string | null;
};

export type ApiPullRequestPreviewResponse = {
    status: 'ok';
    results: PullRequestPreview;
};








export type ProjectFiles = {
    files: string[];
    truncated: boolean;
};

export type ApiProjectFilesResponse = {
    status: 'ok';
    results: ProjectFiles;
};







export type ApiProjectRepositoriesResponse = {
    status: 'ok';
    results: GitRepo[];
};

const PREVIEW_PROJECT_UUID =
    '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';











export const extractPreviewUrlFromComments = (
    commentBodies: string[],
    siteUrl: string,
): string | null => {
    let host: string;
    try {
        host = new URL(siteUrl).host;
    } catch {
        return null;
    }
    const escapedHost = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const previewUrlRegex = new RegExp(
        `https?://${escapedHost}/projects/${PREVIEW_PROJECT_UUID}(?:/[\\w-]+)*`,
        'i',
    );
    for (let i = commentBodies.length - 1; i >= 0; i -= 1) {
        const match = commentBodies[i].match(previewUrlRegex);
        if (match) {
            return match[0];
        }
    }
    return null;
};

export const extractPreviewProjectUuidFromUrl = (
    previewUrl: string,
    siteUrl: string,
): string | null => {
    try {
        const preview = new URL(previewUrl);
        const site = new URL(siteUrl);
        if (preview.host !== site.host) {
            return null;
        }
        const match = preview.pathname.match(
            new RegExp(`^/projects/(${PREVIEW_PROJECT_UUID})(?:/|$)`, 'i'),
        );
        return match?.[1] ?? null;
    } catch {
        return null;
    }
};
