// @ts-nocheck
import {
    type DirectAccessPrincipalRef,
    type DirectAccessResourceType,
} from './directAccess';
import { type KnexPaginatedData } from './knex-paginate';
import { type SavedMergeDefinition, type SavedMergeQuery } from './mergeQuery';
import { type SavedChart } from './savedCharts';



export enum ContentReviewContentType {
    CHART = 'chart',
    DASHBOARD = 'dashboard',
    SQL_CHART = 'sql_chart',
}

export enum ContentReviewRequestStatus {
    PENDING = 'pending',
    APPROVED = 'approved',
    REJECTED = 'rejected',
    CANCELLED = 'cancelled',
}

export type ContentReviewUser = {
    userUuid: string;
    firstName: string;
    lastName: string;
};


export type ContentReviewSimilarContentItem = {
    contentType: ContentReviewContentType;
    contentUuid: string;
    name: string;
    slug: string;
    spaceUuid: string;
    spaceName: string;
    isVerified: boolean;
    score: number;

    matchReason?:
        | 'same_name'
        | 'similar_name'
        | 'potential_duplicate'
        | 'related';
    explanation?: string;
};


export type ChartSimilarityContext = Pick<
    SavedChart,
    'metricQuery' | 'parameters' | 'merge'
>;

export type ChartSimilarityRequest = {
    metricQuery: SavedChart['metricQuery'];
    parameters?: SavedChart['parameters'];
    merge?: SavedMergeDefinition | SavedMergeQuery | null;
};

export type FindSimilarContentBody = {
    contentType: ContentReviewContentType;
    name: string;
    excludeContentUuid: string | null;
    chart?: ChartSimilarityRequest;
};

export type ContentReviewMovedItem = {
    contentType: ContentReviewContentType;
    contentUuid: string;
    name: string;
};


export type ContentReviewGrantedPrincipal = {
    resourceType: DirectAccessResourceType;
    resourceUuid: string;
    principal: DirectAccessPrincipalRef;
};

export type ContentReviewRequest = {
    uuid: string;
    projectUuid: string;
    contentType: ContentReviewContentType;
    contentUuid: string;
    sourceSpaceUuid: string;
    targetSpaceUuid: string | null;
    requestedBy: ContentReviewUser;
    requestNote: string | null;
    similarContent: ContentReviewSimilarContentItem[];
    status: ContentReviewRequestStatus;
    reviewedBy: ContentReviewUser | null;
    reviewedAt: Date | null;
    reviewNote: string | null;
    verifiedOnApprove: boolean | null;
    movedContent: ContentReviewMovedItem[];
    grantedPrincipals: ContentReviewGrantedPrincipal[];
    createdAt: Date;
    updatedAt: Date;
};

export type ContentReviewSettings = {
    projectUuid: string;
    reviewerGroupUuid: string | null;
    verifyOnApproveDefault: boolean;
    slackChannelId: string | null;
};

export type UpdateContentReviewSettings = Partial<
    Omit<ContentReviewSettings, 'projectUuid'>
>;

export enum ContentReviewRequestView {
    TO_REVIEW = 'to-review',
    MINE = 'mine',
}

export type CreateContentReviewRequestBody = {
    contentType: ContentReviewContentType;
    contentUuid: string;
    targetSpaceUuid: string;
    note: string | null;
    similarContent: ContentReviewSimilarContentItem[];
};

export type ApproveContentReviewRequestBody = {
    verify: boolean;
    note: string | null;
};

export type RejectContentReviewRequestBody = {
    note: string;
};


export type ContentReviewContentSummary = {
    name: string;
    slug: string;
};

export type ContentReviewRequestListItem = ContentReviewRequest & {
    content: ContentReviewContentSummary | null;
    sourceSpaceName: string | null;
    targetSpaceName: string | null;
};

export type ContentReviewRequestDetail = ContentReviewRequestListItem & {

    moveSet: ContentReviewMovedItem[];
    canReview: boolean;
    canVerify: boolean;
    verifyByDefault: boolean;
};

export type ApiContentReviewRequestResponse = {
    status: 'ok';
    results: ContentReviewRequestDetail;
};

export type ApiContentReviewRequestOrNullResponse = {
    status: 'ok';
    results: ContentReviewRequest | null;
};

export type ApiContentReviewRequestListResponse = {
    status: 'ok';
    results: KnexPaginatedData<ContentReviewRequestListItem[]>;
};

export type ApiContentReviewSettingsResponse = {
    status: 'ok';
    results: ContentReviewSettings;
};

export enum ContentReviewNotificationEvent {
    SUBMITTED = 'submitted',
    APPROVED = 'approved',
    REJECTED = 'rejected',
}

export const getContentReviewRequestsPath = (projectUuid: string): string =>
    `/projects/${projectUuid}/review-requests`;

export const getContentReviewRequestPath = (
    projectUuid: string,
    requestUuid: string,
): string => `${getContentReviewRequestsPath(projectUuid)}/${requestUuid}`;

export type ApiContentReviewSimilarContentResponse = {
    status: 'ok';
    results: ContentReviewSimilarContentItem[];
};
