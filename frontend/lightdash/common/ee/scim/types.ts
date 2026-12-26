// @ts-nocheck
import { type ScimSchemaType, type ServiceAccount } from '..';

export type SessionServiceAccount = {
    organizationUuid: string;
};

export interface ScimResource {
    schemas: string[];
    id: string;
    meta?: {
        resourceType?: string;
        created?: Date;
        lastModified?: Date;
        location?: string;
        version?: string;
    };
}

export interface LightdashScimExtension {



    role?: string;
}

export interface ScimUserRole {
    value: string;
    display?: string;
    type?: string;
    primary?: boolean;
}

export interface ScimUser extends ScimResource {
    schemas: string[];
    userName: string;
    name?: {
        givenName?: string;
        familyName?: string;
    };
    active?: boolean;
    emails?: {
        value: string;
        primary?: boolean;
    }[];
    roles?: ScimUserRole[];
    [ScimSchemaType.LIGHTDASH_USER_EXTENSION]?: LightdashScimExtension;
}

export interface ScimGroup extends ScimResource {
    schemas: string[];
    id: string;
    displayName: string;
    members?: ScimGroupMember[];
    meta: ScimResource['meta'] & {
        resourceType: 'Group';
        created: Date;
        lastModified: Date;
        location: string;
    };
}

export interface ScimGroupMember {
    value: string;
    display?: string;
}

export interface ScimRole extends ScimResource {
    schemas: ScimSchemaType.ROLE[];
    value: string;
    display?: string;
    type?: string;
    supported: boolean;
    meta: ScimResource['meta'] & {
        resourceType: 'Role';
        created?: Date;
        lastModified?: Date;
        location: string;
    };
}

export type ScimErrorPayload = {
























    scimType?:
        | 'invalidFilter'
        | 'tooMany'
        | 'uniqueness'
        | 'mutability'
        | 'invalidSyntax'
        | 'invalidPath'
        | 'noTarget'
        | 'invalidValue'
        | 'invalidVers'
        | 'sensitive';





    schemas: ScimSchemaType.ERROR[];




    detail: string;





    status: string;
};

export interface ScimListResponse<T extends ScimResource> {
    schemas: ScimSchemaType.LIST_RESPONSE[];
    totalResults: number;
    itemsPerPage: number;
    startIndex: number;
    Resources: T[];
}

export interface ScimUpsertGroup {
    schemas: ScimSchemaType.GROUP[];
    displayName: string;
    members?: ScimGroupMember[];
}

export interface ScimCreateGroupRequest {
    schemas: string[];
    displayName: string;
    members?: ScimGroupMember[];
}

export type ScimUpsertUser = Omit<ScimUser, 'id'> & {
    password?: string;
    title?: string;
};

export type ApiCreateScimServiceAccountRequest = Pick<
    ServiceAccount,
    'expiresAt' | 'description'
>;

export interface ScimServiceProviderConfig {
    schemas: ScimSchemaType.SERVICE_PROVIDER_CONFIG[];
    documentationUri?: string;
    patch: {
        supported: boolean;
    };
    bulk: {
        supported: boolean;
        maxOperations?: number;
        maxPayloadSize?: number;
    };
    filter: {
        supported: boolean;
        maxResults?: number;
    };
    changePassword: {
        supported: boolean;
    };
    sort: {
        supported: boolean;
    };
    etag: {
        supported: boolean;
    };
    authenticationSchemes: {
        type: string;
        name: string;
        description: string;
        specUri?: string;
        documentationUri?: string;
        primary?: boolean;
    }[];
}

export interface ScimSchema extends ScimResource {
    schemas: ScimSchemaType.SCHEMA[];
    name?: string;
    description?: string;
    attributes: ScimSchemaAttribute[];
}

export interface ScimSchemaAttribute {
    name: string;
    type:
        | 'string'
        | 'boolean'
        | 'decimal'
        | 'integer'
        | 'dateTime'
        | 'reference'
        | 'complex';
    multiValued: boolean;
    description?: string;
    required: boolean;
    canonicalValues?: string[];
    caseExact: boolean;
    mutability: 'readOnly' | 'readWrite' | 'immutable' | 'writeOnly';
    returned: 'always' | 'never' | 'default' | 'request';
    uniqueness: 'none' | 'server' | 'global';
    subAttributes?: ScimSchemaAttribute[];
}

export interface ScimResourceType extends ScimResource {
    schemas: ScimSchemaType.RESOURCE_TYPE[];
    name: string;
    description?: string;
    endpoint: string;
    schema: string;
    schemaExtensions?: {
        schema: string;
        required: boolean;
    }[];
}
