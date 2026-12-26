// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { ActionIcon, Button } from '@mantine/core';
import { IconCheck, IconLink } from '@tabler/icons-react';
import { type FC } from 'react';
import { useLocation } from 'react-router';
import { useAsyncClipboard } from '../../../hooks/useAsyncClipboard';
import { shareLinkFor } from '@/lightdash/adapter/share-link'; // SHUZI-PATCH
import { useReportReadOnly } from '@/lightdash/adapter/read-only'; // SHUZI-PATCH
import MantineIcon from '../MantineIcon';

const ShareShortLinkButton: FC<{
    disabled?: boolean;
    withLabel?: boolean;
    url?: { pathname: string; search: string };
}> = ({ disabled, url, withLabel = false }) => {
const shuziBiLocale = shuziBiUseLocale();

const location = useLocation();

    // SHUZI-PATCH
    const shareLink = shareLinkFor(
        url?.pathname ?? location.pathname,
        window.location.origin,
    );
    const isDisabled = disabled;

    const getSharedUrl = async () => shareLink;
    const { handleCopy, copied } = useAsyncClipboard(getSharedUrl);
    const readOnly = useReportReadOnly(); // SHUZI-PATCH

    // SHUZI-PATCH
    if (!shareLink || readOnly) return null;

    if (withLabel) {
        return (
            <Button
                variant="subtle"
                onClick={handleCopy}
                disabled={isDisabled}
                aria-label={copied ? 'Link copied' : 'Copy share link'}
                leftSection={
                    <MantineIcon icon={copied ? IconCheck : IconLink} />
                }
            >
                {copied ? 'Copied' : shuziBiTranslate("lightdash:ui_share_2ec7b25e")}
            </Button>
        );
    }

    return (
        <ActionIcon
            aria-label={copied ? 'Link copied' : 'Copy share link'}
            variant="default"
            onClick={handleCopy}
            disabled={isDisabled}
            color="gray"
        >
            <MantineIcon
                icon={copied ? IconCheck : IconLink}
                color={copied ? 'green' : undefined}
            />
        </ActionIcon>
    );
};

export default ShareShortLinkButton;
