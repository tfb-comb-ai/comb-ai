// @ts-nocheck
type EmailOneTimePassword = {



    createdAt: Date;



    numberOfAttempts: number;
};

type EmailOneTimePasswordExpiring = EmailOneTimePassword & {
    expiresAt: Date;
    isExpired: boolean;
    isMaxAttempts: boolean;
};

export type EmailStatus = {
    email: string;
    isVerified: boolean;
    otp?: EmailOneTimePassword;
};




export type EmailStatusExpiring = EmailStatus & {




    otp?: EmailOneTimePasswordExpiring;
};




export type ApiEmailStatusResponse = {
    status: 'ok';
    results: EmailStatusExpiring;
};
