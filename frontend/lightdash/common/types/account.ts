// @ts-nocheck
import {
    type Account,
    type AccountOrganization,
    type AnonymousAccount,
    type AuthType,
} from './auth';









export type SerializedAccount = {
    organization: AccountOrganization;
    authentication: { type: AuthType };
    user: Omit<Account['user'], 'ability' | 'abilityRules'>;
    embedWriteContext?: AnonymousAccount['embedWriteContext'];
};

export type ApiGetAccountResponse = {
    status: 'ok';
    results: SerializedAccount;
};
