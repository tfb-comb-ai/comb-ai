// @ts-nocheck







export enum CiProviderType {
    GITHUB = 'github',
}






export enum CiCheckState {
    SUCCESS = 'success',
    FAILURE = 'failure',

    PENDING = 'pending',
    CANCELLED = 'cancelled',
    SKIPPED = 'skipped',

    NEUTRAL = 'neutral',
}


export type CiCheck = {
    name: string;
    state: CiCheckState;

    url: string | null;
};








export enum CiMergeState {

    READY = 'ready',

    UNSTABLE = 'unstable',

    BLOCKED = 'blocked',

    CONFLICTS = 'conflicts',

    BEHIND = 'behind',

    DRAFT = 'draft',

    UNKNOWN = 'unknown',
}





export type CiChecks = {
    provider: CiProviderType;

    overall: CiCheckState;






    mergeState: CiMergeState;





    merged: boolean;




    state: 'open' | 'closed';
    checks: CiCheck[];
};






export type ApiCiChecksResponse = {
    status: 'ok';
    results: CiChecks | null;
};


export type MergePullRequestRequestBody = {

    prUrl: string;





    sha?: string;
};


export type MergePullRequestResult = {
    merged: boolean;

    sha: string | null;
};

export type ApiMergePullRequestResponse = {
    status: 'ok';
    results: MergePullRequestResult;
};


export type ClosePullRequestRequestBody = {

    prUrl: string;
};


export type ClosePullRequestResult = {
    state: 'open' | 'closed';
};

export type ApiClosePullRequestResponse = {
    status: 'ok';
    results: ClosePullRequestResult;
};







export type ApiPullRequestDiffResponse = {
    status: 'ok';
    results: { diff: string } | null;
};
