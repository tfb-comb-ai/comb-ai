// @ts-nocheck








export const SLACK_ID_REGEX = /^[CGUW][A-Z0-9]{8,}$/i;






export const UNRECOVERABLE_SLACK_ERRORS = [
    'account_inactive',
    'invalid_auth',
    'missing_scope',
    'channel_not_found',
    'not_in_channel',
    'is_archived',
] as const;





export const getSlackErrorCode = (error: unknown): string | undefined => {
    if (
        error &&
        typeof error === 'object' &&
        'data' in error &&
        error.data &&
        typeof error.data === 'object' &&
        'error' in error.data
    ) {
        return (error.data as { error: string }).error;
    }
    return undefined;
};










export const getSlackInvalidBlockIndices = (error: unknown): number[] => {
    if (getSlackErrorCode(error) !== 'invalid_blocks') return [];
    const { data } = error as { data: Record<string, unknown> };
    const responseMetadata = data.response_metadata;
    if (
        !responseMetadata ||
        typeof responseMetadata !== 'object' ||
        !('messages' in responseMetadata) ||
        !Array.isArray(responseMetadata.messages)
    ) {
        return [];
    }
    const indices = responseMetadata.messages.reduce<Set<number>>(
        (acc, message) => {
            if (typeof message !== 'string' || !message.includes('[ERROR]'))
                return acc;
            const match = message.match(/json-pointer:\/blocks\/(\d+)/);
            if (match) acc.add(Number(match[1]));
            return acc;
        },
        new Set(),
    );
    return [...indices].sort((a, b) => a - b);
};




export const isUnrecoverableSlackError = (error: unknown): boolean => {
    const errorCode = getSlackErrorCode(error);
    return (
        errorCode !== undefined &&
        UNRECOVERABLE_SLACK_ERRORS.includes(
            errorCode as (typeof UNRECOVERABLE_SLACK_ERRORS)[number],
        )
    );
};





export const isSlackMessageTooLongError = (error: unknown): boolean => {
    const errorCode = getSlackErrorCode(error);
    return errorCode === 'msg_too_long' || errorCode === 'msg_blocks_too_long';
};





export const isSlackRateLimitedError = (error: unknown): boolean =>
    error instanceof Error &&
    'code' in error &&
    error.code === 'slack_webapi_rate_limited_error';







export const SLACK_USER_FACING_ERROR_MESSAGES: Record<string, string> = {
    invalid_blocks:
        "Slack rejected this message because it exceeds Slack's size or formatting limits (e.g. dashboard has too many charts, or very long names/descriptions). Please reach out to support if the issue persists.",
    channel_not_found:
        'The Slack channel for this delivery no longer exists. Edit this delivery to choose another channel.',
    not_in_channel:
        "The Lightdash Slack app isn't a member of this channel. Invite the app to the channel or choose a different one.",
    is_archived:
        'This Slack channel has been archived. Edit this delivery to choose another channel.',
    account_inactive:
        'The Lightdash Slack app has been deactivated for your workspace. Ask your admin to reconnect Slack in organization settings, or contact support.',
    invalid_auth:
        'Slack authentication is invalid for your workspace. Ask your admin to reconnect Slack in organization settings, or contact support.',
    missing_scope:
        'The Lightdash Slack app is missing required permissions. Ask your admin to reconnect Slack to grant the new scopes, or contact support.',
};






export const translateSlackError = (
    error: unknown,
): { error: string; slackErrorCode: string } | null => {
    const slackErrorCode = getSlackErrorCode(error);
    if (slackErrorCode && slackErrorCode in SLACK_USER_FACING_ERROR_MESSAGES) {
        return {
            error: SLACK_USER_FACING_ERROR_MESSAGES[slackErrorCode],
            slackErrorCode,
        };
    }
    return null;
};
