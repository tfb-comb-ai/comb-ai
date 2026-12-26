// @ts-nocheck
import { subject } from '@casl/ability';
import { type ContentVerificationInfo } from '../types/contentVerification';





type AbilityCanCheck = {
    can: {
        bivarianceHack(action: string, caslSubject: unknown): boolean;
    }['bivarianceHack'];
};









export const canMutateVerifiedContent = (
    ability: AbilityCanCheck,
    {
        organizationUuid,
        projectUuid,
    }: { organizationUuid: string; projectUuid: string },
    verification: ContentVerificationInfo | null | undefined,
    userUuid: string | undefined,
): boolean => {
    if (!verification) {
        return true;
    }

    if (
        ability.can(
            'manage',
            subject('VerifiedContent', {
                organizationUuid,
                projectUuid,
            }),
        )
    ) {
        return true;
    }

    return !!userUuid && verification.verifiedBy.userUuid === userUuid;
};
