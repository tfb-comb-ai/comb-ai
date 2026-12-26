// @ts-nocheck
import {
    getChartZoomableFields,
    isDashboardChartTileType,
} from '@lightdash/common';
import { useEffect, type FC } from 'react';
import { useExplore } from '../../../hooks/useExplore';
import { useSavedQuery } from '../../../hooks/useSavedQuery';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';

type TileLoaderProps = {
    tileUuid: string;
    savedChartUuid: string;
};





const TileZoomableFieldsLoader: FC<TileLoaderProps> = ({
    tileUuid,
    savedChartUuid,
}) => {
    const projectUuid = useDashboardContext((c) => c.projectUuid);
    const setChartZoomableFields = useDashboardContext(
        (c) => c.setChartZoomableFields,
    );
    const chartQuery = useSavedQuery({
        uuidOrSlug: savedChartUuid,
        projectUuid,
    });
    const { data: explore } = useExplore(
        chartQuery.data?.metricQuery?.exploreName,
    );

    useEffect(() => {
        if (chartQuery.data && explore) {
            setChartZoomableFields(
                tileUuid,
                getChartZoomableFields(explore, chartQuery.data.metricQuery),
            );
        }
    }, [chartQuery.data, explore, setChartZoomableFields, tileUuid]);

    return null;
};




export const DateZoomCrossTabFieldsLoader: FC = () => {
    const dashboardTiles = useDashboardContext((c) => c.dashboardTiles);

    return (
        <>
            {(dashboardTiles ?? [])
                .filter(isDashboardChartTileType)
                .map((tile) =>
                    tile.properties.savedChartUuid ? (
                        <TileZoomableFieldsLoader
                            key={tile.uuid}
                            tileUuid={tile.uuid}
                            savedChartUuid={tile.properties.savedChartUuid}
                        />
                    ) : null,
                )}
        </>
    );
};
