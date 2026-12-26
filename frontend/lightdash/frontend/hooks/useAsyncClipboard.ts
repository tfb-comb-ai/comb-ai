// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { useCallback, useState } from 'react';
import useToaster from './toaster/useToaster';








export const useAsyncClipboard = (
    asyncOperation: () => Promise<string | undefined>,
) => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess } = useToaster();
    const [copied, setCopied] = useState(false);

    const handleCopy = useCallback(async () => {
        if ('clipboard' in navigator) {
            if (typeof ClipboardItem !== 'undefined' && navigator.clipboard) {



                const shareUrl = new ClipboardItem({
                    'text/plain': asyncOperation().then(
                        (s) => new Blob([s ?? ''], { type: 'text/plain' }),
                    ),
                });
                await navigator.clipboard.write([shareUrl]);
            } else {



                const response = await asyncOperation();
                await navigator.clipboard.writeText(response ?? '');
            }

            setCopied(true);
            showToastSuccess({ title: shuziBiTranslate("lightdash:ui_link_copied_to_clipboard_c010d6a8") });
            setTimeout(() => setCopied(false), 1000);
        }
    }, [asyncOperation, showToastSuccess, shuziBiLocale]);

    return {
        copied,
        handleCopy,
    };
};
