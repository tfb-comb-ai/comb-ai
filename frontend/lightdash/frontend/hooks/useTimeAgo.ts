// @ts-nocheck
import { useInterval } from '@mantine/hooks';
import { parseISO } from 'date-fns';
import { biTimeAgo, useBiLocale } from '@/lightdash/adapter/i18n'; // SHUZI-PATCH
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStableCallback } from './useStableCallback';

export const useTimeAgo = (
    dateOrString: Date | string,
    interval: number = 10000,
) => {
    const parsed = useMemo(() => {
        return typeof dateOrString === 'string'
            ? parseISO(dateOrString)
            : dateOrString;
    }, [dateOrString]);

    const locale = useBiLocale(); // SHUZI-PATCH
    const getTimeAgo = useCallback(() => {
        const timeAgo = biTimeAgo(parsed); // SHUZI-PATCH

        return timeAgo;
    }, [parsed, locale]); // SHUZI-PATCH

    const [timeAgo, setTimeAgo] = useState<string>(getTimeAgo());
    const timeAgoRef = useRef(timeAgo);
    const updateTimeAgo = useCallback(() => {
        const nextTimeAgo = getTimeAgo();

        if (timeAgoRef.current === nextTimeAgo) return;

        timeAgoRef.current = nextTimeAgo;
        setTimeAgo(nextTimeAgo);
    }, [getTimeAgo]);



    const tick = useStableCallback(updateTimeAgo);
    useInterval(tick, interval, { autoInvoke: true });

    useEffect(() => {
        updateTimeAgo();
    }, [parsed, updateTimeAgo]);

    return timeAgo;
};
