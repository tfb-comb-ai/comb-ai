// @ts-nocheck
import { useLayoutEffect, useState, type PropsWithChildren } from 'react';
import { createPortal } from 'react-dom';
import classes from './StableContent.module.css';


export const StableContent = ({
    target,
    children,
}: PropsWithChildren<{ target: HTMLElement | null }>) => {
    const [host] = useState(() => document.createElement('div'));

    useLayoutEffect(() => {
        host.className = classes.host;
        target?.appendChild(host);
        return () => host.remove();
    }, [host, target]);

    return createPortal(children, host);
};
