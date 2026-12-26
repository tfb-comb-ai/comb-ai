// @ts-nocheck
import { type ProjectMemberRole } from './projectMemberRole';

export type ProjectGroupAccess = {
    projectUuid: string;
    groupUuid: string;




    role: ProjectMemberRole | (string & {});
};

export type CreateProjectGroupAccess = ProjectGroupAccess;

export type UpdateProjectGroupAccess = ProjectGroupAccess;

export type DeleteProjectGroupAccess = Pick<
    ProjectGroupAccess,
    'projectUuid' | 'groupUuid'
>;







export type GroupProjectAccessSetupEntry = {
    groupName: string;
    projectName?: string;
    projectUuid?: string;
    role: string;
};

export type ApiCreateProjectGroupAccess = {
    status: 'ok';
    results: ProjectGroupAccess;
};

export type ApiUpdateProjectGroupAccess = {
    status: 'ok';
    results: ProjectGroupAccess;
};
