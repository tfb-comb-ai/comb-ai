// @ts-nocheck
import { type ApiSuccess } from '../../types/api/success';
import { type ProjectMemberRole } from '../../types/projectMemberRole';

export type HomepageMarkdownBlock = {
    id: string;
    type: 'markdown';
    config: { content: string };
};




export type HomepageHeroDensity = 'full' | 'compact';

export type HomepageAskAiHeroBlock = {
    id: string;
    type: 'ask-ai-hero';
    config: {
        showGreeting: boolean;


        showRecommendedActions?: boolean;
        density?: HomepageHeroDensity;
    };
};




export type HomepageGreetingBlock = {
    id: string;
    type: 'greeting';
    config: { subtitle: string; density?: HomepageHeroDensity };
};

export type HomepageCollectionItemRef = {
    contentType: 'chart' | 'dashboard' | 'space' | 'data_app' | 'document';
    uuid: string;
};











export type HomepageCollectionSource =
    | 'manual'
    | 'most-viewed'
    | 'recently-updated'
    | 'pinned'
    | 'favorites'
    | 'recently-viewed'
    | 'verified';



export const PERSONAL_COLLECTION_SOURCES: HomepageCollectionSource[] = [
    'favorites',
    'recently-viewed',
];

export const isPersonalCollectionSource = (
    source: HomepageCollectionSource,
): boolean => PERSONAL_COLLECTION_SOURCES.includes(source);

export const DEFAULT_COLLECTION_LIMIT = 6;
export const MAX_COLLECTION_LIMIT = 24;

export type HomepageCollectionBlock = {
    id: string;
    type: 'collection';
    config: {
        title: string;



        items: HomepageCollectionItemRef[];
        source?: HomepageCollectionSource;

        verifiedOnly?: boolean;

        limit?: number;

        layout?: HomepageContentLayout;


        contentTypes?: HomepageCollectionItemRef['contentType'][];
    };
};

export const collectionSourceOf = (
    config: HomepageCollectionBlock['config'],
): HomepageCollectionSource => config.source ?? 'manual';

export const collectionLimitOf = (
    config: HomepageCollectionBlock['config'],
): number =>
    Math.min(config.limit ?? DEFAULT_COLLECTION_LIMIT, MAX_COLLECTION_LIMIT);

export type HomepageResourceKind =
    | 'video'
    | 'doc'
    | 'link'
    | 'claude'
    | 'youtube'
    | 'data-app';

export type HomepageResourceItem = {
    title: string;
    url: string;
    kind: HomepageResourceKind;

    description?: string;
    imageUrl?: string;



    appUuid?: string;
};




export type HomepageContentLayout = 'card' | 'list';

export type HomepageResourcesLayout = HomepageContentLayout;

export type HomepageResourcesBlock = {
    id: string;
    type: 'resources';
    config: {
        title: string;
        items: HomepageResourceItem[];

        layout?: HomepageResourcesLayout;

        showDescriptions?: boolean;
    };
};


export type HomepageLinkMetadata = {
    kind: HomepageResourceKind;
    title: string | null;
    description: string | null;
    imageUrl: string | null;
};

export type HomepageAnnouncementsBlock = {
    id: string;
    type: 'announcements';

    config: {
        title: string;


        collapseAfterFirst?: boolean;
    };
};

export type HomepageQuickActionTarget =
    | { type: 'ask-ai' }
    | { type: 'run-query' }
    | { type: 'browse-dashboards' }
    | { type: 'browse-spaces' }
    | { type: 'dashboard'; dashboardUuid: string; label: string }
    | { type: 'space'; spaceUuid: string; label: string }

    | { type: 'my-space' };



export type HomepageQuickAction = HomepageQuickActionTarget & {
    primary?: boolean;
};

export type HomepageQuickActionsBlock = {
    id: string;
    type: 'quick-actions';
    config: { actions: HomepageQuickAction[] };
};


export type HomepageCtaTarget =
    | HomepageQuickActionTarget
    | { type: 'link'; url: string };




export type HomepageCtaTheme =
    | 'brand'
    | 'accent'
    | 'dark'
    | 'neutral'
    | 'custom';



export type HomepageCtaBackground = 'none' | 'card' | 'theme';


export type HomepageCtaAlign = 'left' | 'center' | 'right';

export type HomepageCtaBlock = {
    id: string;
    type: 'cta';
    config: {

        title?: string;
        description?: string;
        buttonLabel: string;
        target: HomepageCtaTarget;

        theme?: HomepageCtaTheme;

        customColor?: string;

        background?: HomepageCtaBackground;

        align?: HomepageCtaAlign;
    };
};

export type HomepageMetricRef = {
    tableName: string;
    metricName: string;
    label: string;
};

export type HomepageMetricsBlock = {
    id: string;
    type: 'metrics';
    config: { title: string; items: HomepageMetricRef[] };
};

export type HomepageFavoritesBlock = {
    id: string;
    type: 'favorites';
    config: { title: string };
};

export type HomepageRecentBlock = {
    id: string;
    type: 'recent';
    config: { title: string };
};

export type HomepageRecommendedActionKey =
    | 'connect-warehouse'
    | 'add-semantic-layer'
    | 'connect-source-control'
    | 'connect-slack';

export const HOMEPAGE_RECOMMENDED_ACTION_SCOPES: Record<
    HomepageRecommendedActionKey,
    'organization' | 'project'
> = {
    'connect-warehouse': 'organization',
    'add-semantic-layer': 'project',
    'connect-source-control': 'organization',
    'connect-slack': 'organization',
};

export const SKIPPABLE_HOMEPAGE_RECOMMENDED_ACTION_KEYS = [
    'add-semantic-layer',
    'connect-source-control',
    'connect-slack',
] as const satisfies readonly HomepageRecommendedActionKey[];

export type SkippableHomepageRecommendedActionKey =
    (typeof SKIPPABLE_HOMEPAGE_RECOMMENDED_ACTION_KEYS)[number];

export type SkipHomepageRecommendedActionRequest = {
    actionKey: HomepageRecommendedActionKey;
};

export type ApiHomepageRecommendedActionSkipsResponse = ApiSuccess<
    SkippableHomepageRecommendedActionKey[]
>;

export type HomepageBlock =
    | HomepageMarkdownBlock
    | HomepageAskAiHeroBlock
    | HomepageGreetingBlock
    | HomepageCollectionBlock
    | HomepageResourcesBlock
    | HomepageAnnouncementsBlock
    | HomepageMetricsBlock
    | HomepageQuickActionsBlock
    | HomepageCtaBlock
    | HomepageFavoritesBlock
    | HomepageRecentBlock;

export type HomepageAudience =
    | { type: 'everyone' }
    | { type: 'groups'; groupUuids: string[] }
    | { type: 'roles'; roles: ProjectMemberRole[] };

export type PublishProjectHomepageRequest = {
    audience: HomepageAudience;
};

export type HomepageAssignment = {
    assignmentUuid: string;
    homepageUuid: string;
    homepageName: string;
    targetType: 'group' | 'role';
    groupUuid: string | null;
    groupName: string | null;
    role: ProjectMemberRole | null;
    priority: number;
};

export type UpdateHomepageGroupPrioritiesRequest = {

    groupUuids: string[];
};

export type ApiHomepageAssignmentsResponse = ApiSuccess<HomepageAssignment[]>;

export type HomepageRecentlyViewedItem = {
    contentType: 'chart' | 'dashboard';
    uuid: string;
    viewedAt: Date;
};

export type ApiRecentlyViewedResponse = ApiSuccess<
    HomepageRecentlyViewedItem[]
>;

export type HomepageRow = {
    id: string;
    blocks: HomepageBlock[];
};

export type HomepageConfig = {
    version: 1;
    rows: HomepageRow[];
};

export const HOMEPAGE_MAX_BLOCKS_PER_ROW = 2;

export const defaultHomepageConfig = (): HomepageConfig => ({
    version: 1,
    rows: [
        {
            id: 'row-1',
            blocks: [
                {
                    id: 'block-1',
                    type: 'markdown',
                    config: {
                        content:
                            '## Welcome\n\nEdit this homepage to get started.',
                    },
                },
            ],
        },
    ],
});




const migrateBlock = (block: HomepageBlock): HomepageBlock => {
    if ((block.type as string) !== 'hero') return block;
    const legacyConfig = (block as { config: Record<string, unknown> }).config;
    const title =
        typeof legacyConfig.title === 'string' ? legacyConfig.title : '';
    const subtitle =
        typeof legacyConfig.subtitle === 'string' ? legacyConfig.subtitle : '';
    const content = subtitle ? `## ${title}\n\n${subtitle}` : `## ${title}`;
    return { id: block.id, type: 'markdown', config: { content } };
};

export const migrateHomepageConfig = (
    config: HomepageConfig,
): HomepageConfig => ({
    ...config,


    rows: config.rows
        .map((row) => ({
            ...row,
            blocks: row.blocks.map(migrateBlock),
        }))
        .filter((row) => row.blocks.length > 0),
});

export type ProjectHomepage = {
    homepageUuid: string;
    projectUuid: string;
    name: string;
    draftConfig: HomepageConfig;
    publishedConfig: HomepageConfig | null;
    isDefault: boolean;
    createdByUserUuid: string | null;
    createdAt: Date;
    updatedAt: Date;
};

export type PublishedProjectHomepage = {
    homepageUuid: string;
    name: string;
    config: HomepageConfig;
};

export type ResolvedHomepage = {
    type: 'homepage';
    homepage: PublishedProjectHomepage;
};

export type HomepageResolutionSource =
    | { type: 'group'; groupUuid: string; priority: number }
    | { type: 'role'; role: ProjectMemberRole }
    | { type: 'default' };

export type ResolvedPublishedHomepage = {
    homepage: PublishedProjectHomepage;
    source: HomepageResolutionSource;
};

export type HomepageViewAsTarget =
    | { type: 'user'; userUuid: string }
    | { type: 'group'; groupUuid: string }
    | { type: 'role'; role: ProjectMemberRole };

export type HomepageViewAsReason = HomepageResolutionSource;

export type HomepageViewAsResult = {
    resolved: ResolvedHomepage | null;
    reason: HomepageViewAsReason | null;
};

export type ApiHomepageViewAsResponse = ApiSuccess<HomepageViewAsResult>;

export type ApiResolvedHomepageResponse = ApiSuccess<ResolvedHomepage | null>;

export type CreateProjectHomepageRequest = {
    name: string;
    duplicateFrom?: string;
};

export type UpdateProjectHomepageDraftRequest = {
    name?: string;
    draftConfig: HomepageConfig;

    baseUpdatedAt: Date;
};

export type ApiHomepageLinkMetadataResponse = ApiSuccess<HomepageLinkMetadata>;

export type ApiProjectHomepageResponse = ApiSuccess<ProjectHomepage>;
export type ApiProjectHomepagesResponse = ApiSuccess<ProjectHomepage[]>;
export type ApiProjectHomepageOrNullResponse =
    ApiSuccess<ProjectHomepage | null>;






export enum AnnouncementCategory {

    LAUNCH = 'launch',

    UPDATE = 'update',

    HEADS_UP = 'heads_up',
}

export const ANNOUNCEMENT_CATEGORY_META: Record<
    AnnouncementCategory,
    { label: string; color: string }
> = {
    [AnnouncementCategory.LAUNCH]: { label: 'Launch', color: 'green' },
    [AnnouncementCategory.UPDATE]: { label: 'Update', color: 'violet' },
    [AnnouncementCategory.HEADS_UP]: { label: 'Heads up', color: 'orange' },
};

export type ProjectAnnouncement = {
    announcementUuid: string;
    projectUuid: string;
    title: string;
    body: string | null;
    category: AnnouncementCategory | null;
    pinned: boolean;
    published: boolean;





    pendingSlackChannelId: string | null;




    scheduledPublishAt: Date | null;
    createdByUserUuid: string | null;
    authorName: string | null;
    createdAt: Date;
    updatedAt: Date;
};

export type AnnouncementsPage = {
    items: ProjectAnnouncement[];
    totalCount: number;
};

export type CreateAnnouncementRequest = {
    title: string;
    body: string | null;
    category: AnnouncementCategory | null;




    slackChannelId?: string | null;






    publishNow?: boolean;




    scheduledPublishAt?: Date;
};


export type UpdateAnnouncementRequest = {
    title?: string;
    body?: string | null;
    category?: AnnouncementCategory | null;
    pinned?: boolean;

    slackChannelId?: string | null;




    scheduledPublishAt?: Date | null;





    publishNow?: boolean;
};


export const ANNOUNCEMENT_BODY_MAX_LENGTH = 8000;

export type ApiAnnouncementsResponse = ApiSuccess<AnnouncementsPage>;
export type ApiAnnouncementResponse = ApiSuccess<ProjectAnnouncement>;
export type ApiAnnouncementImageUploadResponse = ApiSuccess<{ url: string }>;
