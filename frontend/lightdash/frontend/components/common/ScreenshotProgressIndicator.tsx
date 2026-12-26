// @ts-nocheck
import { SCREENSHOT_PROGRESS_INDICATOR_ID } from '@lightdash/common';
import { type FC } from 'react';

type ScreenshotProgressIndicatorProps = {
    expectedTileUuids: string[];
    readyTileUuids: string[];
    erroredTileUuids: string[];
};









const ScreenshotProgressIndicator: FC<ScreenshotProgressIndicatorProps> = ({
    expectedTileUuids,
    readyTileUuids,
    erroredTileUuids,
}) => (
    <div
        id={SCREENSHOT_PROGRESS_INDICATOR_ID}
        data-tiles-expected={JSON.stringify(expectedTileUuids)}
        data-tiles-ready={JSON.stringify(readyTileUuids)}
        data-tiles-errored={JSON.stringify(erroredTileUuids)}
        style={{ display: 'none' }}
        aria-hidden="true"
    />
);

export default ScreenshotProgressIndicator;
