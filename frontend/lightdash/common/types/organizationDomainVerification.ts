// @ts-nocheck
import { type EmailStatusExpiring } from './email';






export type VerifiedDomain = {
    organizationUuid: string;
    domain: string;
    verifiedAt: Date;
    verifiedByUserUuid: string | null;
};





export type DomainVerificationStatus = Pick<EmailStatusExpiring, 'otp'> & {
    domain: string;
    isVerified: boolean;
};






export type RequestDomainVerification = {
    domain: string;
    challengeEmail: string;
};

export type ConfirmDomainVerification = {
    domain: string;
    passcode: string;
};

export type ApiVerifiedDomainsResponse = {
    status: 'ok';
    results: VerifiedDomain[];
};

export type ApiDomainVerificationStatusResponse = {
    status: 'ok';
    results: DomainVerificationStatus;
};
