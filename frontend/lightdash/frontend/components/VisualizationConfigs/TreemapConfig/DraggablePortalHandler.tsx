// @ts-nocheck
import { type DraggableStateSnapshot } from '@hello-pangea/dnd';
import { type FC } from 'react';
import { createPortal } from 'react-dom';
import { usePortalTarget } from '../../../providers/PortalTarget/usePortalTarget';

type DraggablePortalHandlerProps = {
    snapshot: DraggableStateSnapshot;
};





export const DraggablePortalHandler: FC<
    React.PropsWithChildren<DraggablePortalHandlerProps>
> = ({ children, snapshot }) => {
    const portalTarget = usePortalTarget();
    if (snapshot.isDragging) return createPortal(children, portalTarget);
    return <>{children}</>;
};
