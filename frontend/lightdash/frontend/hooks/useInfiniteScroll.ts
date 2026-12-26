// @ts-nocheck
import { useCallback, useEffect, useRef, type UIEvent } from 'react';

const DEFAULT_THRESHOLD = 200;

type UseInfiniteScrollArgs = {
    fetchNextPage: () => unknown;

    isFetching: boolean;
    hasMore: boolean;

    threshold?: number;
};

type UseInfiniteScroll = {
    containerRef: React.MutableRefObject<HTMLDivElement | null>;
    onScroll: (event: UIEvent<HTMLDivElement>) => void;
    scrollToTop: () => void;

    checkNow: () => void;
};





export const useInfiniteScroll = ({
    fetchNextPage,
    isFetching,
    hasMore,
    threshold = DEFAULT_THRESHOLD,
}: UseInfiniteScrollArgs): UseInfiniteScroll => {
    const containerRef = useRef<HTMLDivElement | null>(null);

    const fetchMoreIfNearBottom = useCallback(
        (container: HTMLDivElement | null | undefined) => {
            if (!container) return;
            const { scrollHeight, scrollTop, clientHeight } = container;
            if (
                scrollHeight - scrollTop - clientHeight < threshold &&
                !isFetching &&
                hasMore
            ) {
                void fetchNextPage();
            }
        },
        [fetchNextPage, hasMore, isFetching, threshold],
    );

    const onScroll = useCallback(
        (event: UIEvent<HTMLDivElement>) =>
            fetchMoreIfNearBottom(event.target as HTMLDivElement),
        [fetchMoreIfNearBottom],
    );

    const checkNow = useCallback(
        () => fetchMoreIfNearBottom(containerRef.current),
        [fetchMoreIfNearBottom],
    );



    useEffect(() => {
        checkNow();
    }, [checkNow]);

    const scrollToTop = useCallback(() => {
        if (containerRef.current) {
            containerRef.current.scrollTop = 0;
        }
    }, []);

    return { containerRef, onScroll, scrollToTop, checkNow };
};
