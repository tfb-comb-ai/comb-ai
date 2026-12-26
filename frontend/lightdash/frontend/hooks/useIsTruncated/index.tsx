// @ts-nocheck
import { useElementSize, useMergedRef } from '@mantine/hooks';
import { useEffect, useRef, useState } from 'react';






export const useIsTruncated = <T extends HTMLElement = any>(
    selector?: string,
) => {
    const nodeRef = useRef<T>(null);
    const { ref: sizeRef, width } = useElementSize<T>();
    const ref = useMergedRef(nodeRef, sizeRef);
    const [isTruncated, setIsTruncated] = useState(false);

    useEffect(() => {
        if (!nodeRef.current) return;
        const element = selector
            ? nodeRef.current.querySelector<HTMLElement>(selector)
            : nodeRef.current;
        if (!element) return;
        setIsTruncated(element.scrollWidth > element.clientWidth);
    }, [width, selector]);

    return {
        ref,
        isTruncated,
    } as const;
};
