// @ts-nocheck
import { useEffect, useRef, type FC, type ReactNode } from 'react';

type StickyWithDetectionProps = {



    children: ReactNode;



    offset?: number;



    scrollContainer?: HTMLElement | null;



    onStuckChange: (isStuck: boolean) => void;
};
















export const StickyWithDetection: FC<StickyWithDetectionProps> = ({
    children,
    offset = 0,
    scrollContainer,
    onStuckChange,
}) => {
    const sentinelRef = useRef<HTMLDivElement>(null);
    const onStuckChangeRef = useRef(onStuckChange);

    useEffect(() => {
        onStuckChangeRef.current = onStuckChange;
    }, [onStuckChange]);

    useEffect(() => {
        const sentinel = sentinelRef.current;
        if (!sentinel) return;

        const rootMargin = offset > 0 ? `-${offset}px 0px 0px 0px` : '0px';
        const observer = new IntersectionObserver(
            ([entry]) => {
                onStuckChangeRef.current(!entry.isIntersecting);
            },
            {
                root: scrollContainer,
                threshold: 0,
                rootMargin,
            },
        );

        observer.observe(sentinel);

        return () => {
            observer.disconnect();
        };
    }, [offset, scrollContainer]);

    return (
        <>
            <div
                ref={sentinelRef}
                style={{
                    height: '1px',
                    marginTop: '-1px',
                    pointerEvents: 'none',
                }}
            />
            {children}
        </>
    );
};
