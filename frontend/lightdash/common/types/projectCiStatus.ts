// @ts-nocheck







export type ProjectCiStatus = {
    projectUuid: string;
    hasPreviewDeployWorkflow: boolean;

    workflowPath: string | null;

    detectedCommitSha: string | null;
    checkedAt: Date;
};







export type ApiProjectCiStatusResponse = {
    status: 'ok';
    results: ProjectCiStatus | null;
};
