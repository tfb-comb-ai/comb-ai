// @ts-nocheck
import { type ApiSuccess } from '../../types/api/success';



export type HomepageOpening = 'ask-first' | 'content-first';

export const HOMEPAGE_OPENINGS: HomepageOpening[] = [
    'ask-first',
    'content-first',
];

export const isHomepageOpening = (value: unknown): value is HomepageOpening =>
    typeof value === 'string' &&
    HOMEPAGE_OPENINGS.includes(value as HomepageOpening);





export type OrganizationHomepageSettings = {
    organizationUuid: string;
    enabled: boolean;
    opening: HomepageOpening | null;
};

export type UpdateOrganizationHomepageSettings = {
    enabled: boolean;
    opening: HomepageOpening | null;
};



export const HOMEPAGE_DEFAULT_GREETING_SUBTITLE =
    'Pick up where you left off, or start something new.';

export type ApiOrganizationHomepageSettingsResponse =
    ApiSuccess<OrganizationHomepageSettings>;
