// @ts-nocheck
import { useContext } from 'react';
import { PortalTargetContext } from './PortalTargetContext';




export const usePortalTarget = (): HTMLElement => {
    const selector = useContext(PortalTargetContext);
    return (
        (selector ? document.querySelector<HTMLElement>(selector) : null) ??
        document.body
    );
};
