// @ts-nocheck
import { SCREENSHOT_READY_INDICATOR_ID } from '@lightdash/common';
import { type FC } from 'react';

type ScreenshotReadyIndicatorProps = {
    tilesTotal: number;
    tilesReady: number;
    tilesErrored: number;
};







const ScreenshotReadyIndicator: FC<ScreenshotReadyIndicatorProps> = ({
    tilesTotal,
    tilesReady,
    tilesErrored,
}) => {
    const status = tilesErrored > 0 ? 'completed-with-errors' : 'ready';

    return (
        <div
            id={SCREENSHOT_READY_INDICATOR_ID}
            data-status={status}
            data-tiles-total={tilesTotal}
            data-tiles-ready={tilesReady}
            data-tiles-errored={tilesErrored}
            style={{ display: 'none' }}
            aria-hidden="true"
        />
    );
};

export default ScreenshotReadyIndicator;
