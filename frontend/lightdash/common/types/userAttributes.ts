// @ts-nocheck
import type {
    ApiContentAsCodeListResponse,
    ApiContentAsCodeUpsertResponse,
} from './contentAsCode/base';

export type UserAttribute = {
    uuid: string;
    createdAt: Date;
    name: string;
    organizationUuid: string;
    description?: string;
    users: UserAttributeValue[];
    groups: GroupAttributeValue[];
    attributeDefaults: string[] | null;

    attributeDefault: string | null;
};

export type UserAttributeValue = {
    userUuid: string;
    email: string;
    values: string[];

    value: string;
};

export type GroupAttributeValue = {
    groupUuid: string;
    values: string[];

    value: string;
};

export type UserAttributeValueMap = Record<string, string[]>;

export type CreateUserAttributeValue = {
    userUuid: string;
    values?: string[];

    value?: string;
};

export type CreateGroupAttributeValue = {
    groupUuid: string;
    values?: string[];

    value?: string;
};

export type CreateUserAttribute = {
    name: string;
    description?: string;

    attributeDefaults?: string[] | null;

    attributeDefault?: string[] | string | null;
    users: CreateUserAttributeValue[];
    groups: CreateGroupAttributeValue[];
};





export const getUserAttributeValues = (entry: {
    values?: string[];
    value?: string;
}): string[] => {
    if (entry.values && entry.values.length > 0) {
        return entry.values;
    }
    if (entry.value !== undefined && entry.value !== '') {
        return [entry.value];
    }
    return [];
};






export const getAttributeDefaultValues = (entry: {
    attributeDefaults?: string[] | null;
    attributeDefault?: string[] | string | null;
}): string[] | null => {
    if (entry.attributeDefaults !== undefined) {
        const defaults = entry.attributeDefaults;
        return defaults && defaults.length > 0 ? defaults : null;
    }
    const legacy = entry.attributeDefault;
    if (legacy == null) {
        return null;
    }
    if (Array.isArray(legacy)) {
        return legacy.length > 0 ? legacy : null;
    }
    return legacy === '' ? null : [legacy];
};






export type UserAttributeSetupGroupMapping = {
    group: string;
    values: string[];
};





export type UserAttributeSetupEntry = {
    name: string;
    description?: string;
    attributeDefault: string[] | null;
    groups: UserAttributeSetupGroupMapping[];
};

export type ApiUserAttributesResponse = {
    status: 'ok';
    results: UserAttribute[];
};

export type ApiCreateUserAttributeResponse = {
    status: 'ok';
    results: UserAttribute;
};

export type UserAttributeAsCode = {
    version: 1;
    name: string;
    description: string | null;
    attributeDefaults: string[] | null;
    users: { email: string; values: string[] }[];
    groups: { name: string; values: string[] }[];
};

export type ApiUserAttributeAsCodeListResponse = ApiContentAsCodeListResponse<{
    userAttributes: UserAttributeAsCode[];
}>;

export type ApiUserAttributeAsCodeUpsertResponse =
    ApiContentAsCodeUpsertResponse;
