// @ts-nocheck
import {
    ChartType,
    deriveDataAppVizPivotConfig,
    type DataAppViz,
    type ItemsMap,
} from '@lightdash/common';
import { useCallback } from 'react';
import { autoMapDataAppVizFields } from '../../../features/chartTypes/utils/autoMapDataAppVizFields';
import {
    explorerActions,
    useExplorerDispatch,
} from '../../../features/explorer/store';










export const useSelectProjectChartType = () => {
    const dispatch = useExplorerDispatch();

    return useCallback(
        (dataAppViz: DataAppViz, itemsMap: ItemsMap) => {
            const fields = dataAppViz.schema?.fields ?? [];
            const fieldMapping = autoMapDataAppVizFields(fields, itemsMap);
            dispatch(
                explorerActions.setChartType({
                    chartType: ChartType.DATA_APP_VIZ,
                }),
            );
            dispatch(
                explorerActions.setChartConfig({
                    chartConfig: {
                        type: ChartType.DATA_APP_VIZ,
                        config: {
                            dataAppVizUuid: dataAppViz.dataAppVizUuid,
                            fieldMapping,
                            optionValues: {},
                        },
                    },
                }),
            );
            dispatch(
                explorerActions.setPivotConfig(
                    deriveDataAppVizPivotConfig(fields, fieldMapping),
                ),
            );
        },
        [dispatch],
    );
};






export const useCreateProjectChartType = () => {
    const dispatch = useExplorerDispatch();

    return useCallback(() => {
        dispatch(
            explorerActions.setChartType({
                chartType: ChartType.DATA_APP_VIZ,
            }),
        );
        dispatch(
            explorerActions.setChartConfig({
                chartConfig: { type: ChartType.DATA_APP_VIZ },
            }),
        );
        dispatch(explorerActions.setPivotConfig(undefined));
    }, [dispatch]);
};
