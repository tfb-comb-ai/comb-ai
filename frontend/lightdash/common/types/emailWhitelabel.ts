// @ts-nocheck















export type EmailDnsRecord = {
    purpose: 'dkim' | 'return-path';
    type: 'TXT' | 'CNAME';

    name: string;

    value: string;
    verified: boolean;
};










export type EmailWhitelabelStatus =
    | 'pending'
    | 'verified'
    | 'enabled'
    | 'failed';





export type OrganizationEmailWhitelabel = {
    organizationUuid: string;

    domain: string;

    fromEmail: string;

    fromName: string | null;
    status: EmailWhitelabelStatus;
    dkimVerified: boolean;
    returnPathVerified: boolean;

    isVerified: boolean;
    isEnabled: boolean;
    dnsRecords: EmailDnsRecord[];

    lastCheckedAt: Date | null;
    createdAt: Date;
};






export type CreateEmailWhitelabel = {
    domain: string;
    fromEmail: string;
    fromName?: string | null;
};


export type UpdateEmailWhitelabel = {
    isEnabled: boolean;
};

export type ApiEmailWhitelabelResponse = {
    status: 'ok';
    results: OrganizationEmailWhitelabel | null;
};







export type EmailSenderIdentity = {
    from: string | null;
    replyTo: string | null;
};
