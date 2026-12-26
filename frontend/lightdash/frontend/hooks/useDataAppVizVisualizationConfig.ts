// @ts-nocheck
import {
    type DataAppVizChart,
    type DataAppVizFieldMapping,
    type DataAppVizOptionValue,
    type DataAppVizOptionValues,
} from '@lightdash/common';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';






export type SelectedDataAppViz = Pick<
    DataAppVizChart,
    'dataAppVizUuid' | 'dataAppVizVersion' | 'fieldMapping'
> &
    Required<Pick<DataAppVizChart, 'optionValues'>>;

export interface DataAppVizVisualizationConfigAndData {
    validConfig: SelectedDataAppViz | null;
    dataAppVizUuid: string | null;





    setDataAppVizUuid: (
        dataAppVizUuid: string,
        fieldMapping: DataAppVizFieldMapping,
    ) => void;
    setDataAppVizVersion: (dataAppVizVersion: number) => void;





    upgradeDataAppVizVersion: (
        dataAppVizVersion: number,
        fieldMapping: DataAppVizFieldMapping,
        optionValues: DataAppVizOptionValues,
    ) => void;

    clearDataAppViz: () => void;
    setField: (fieldName: string, fieldId: string | string[] | null) => void;

    setOption: (
        dataAppVizUuid: string,
        optionName: string,
        value: DataAppVizOptionValue,
    ) => void;
}



export const readDataAppVizUuid = (
    chartConfig: DataAppVizChart | undefined,
): string | null => {
    const uuid = chartConfig?.dataAppVizUuid;
    return typeof uuid === 'string' && uuid !== '' ? uuid : null;
};

const toSelected = (
    chartConfig: DataAppVizChart | undefined,
): SelectedDataAppViz | null => {
    const dataAppVizUuid = readDataAppVizUuid(chartConfig);
    return chartConfig !== undefined && dataAppVizUuid !== null
        ? {
              dataAppVizUuid,
              dataAppVizVersion: chartConfig.dataAppVizVersion,
              fieldMapping: chartConfig.fieldMapping,
              optionValues: chartConfig.optionValues ?? {},
          }
        : null;
};





const useDataAppVizVisualizationConfig = (
    initialChartConfig: DataAppVizChart | undefined,
    onConfigChange?: (config: SelectedDataAppViz | null) => void,
): DataAppVizVisualizationConfigAndData => {
    const [config, setConfigState] = useState<SelectedDataAppViz | null>(() =>
        toSelected(initialChartConfig),
    );




    const configRef = useRef(config);
    const onConfigChangeRef = useRef(onConfigChange);
    onConfigChangeRef.current = onConfigChange;



    const isOwningChartConfigRef = useRef(true);
    useLayoutEffect(() => {
        isOwningChartConfigRef.current = true;
        return () => {
            isOwningChartConfigRef.current = false;
        };
    }, []);



    const externalDataAppVizUuid = readDataAppVizUuid(initialChartConfig);
    const externalDataAppVizVersion = initialChartConfig?.dataAppVizVersion;
    useLayoutEffect(() => {
        const currentUuid = configRef.current?.dataAppVizUuid ?? null;
        const currentVersion = configRef.current?.dataAppVizVersion;
        if (
            externalDataAppVizUuid === currentUuid &&
            externalDataAppVizVersion === currentVersion
        ) {
            return;
        }
        const next = toSelected(initialChartConfig);
        configRef.current = next;
        setConfigState(next);
    }, [externalDataAppVizUuid, externalDataAppVizVersion, initialChartConfig]);

    const commit = useCallback((next: SelectedDataAppViz | null) => {
        configRef.current = next;
        setConfigState(next);
        onConfigChangeRef.current?.(next);
    }, []);

    const setDataAppVizUuid = useCallback(
        (newDataAppVizUuid: string, fieldMapping: DataAppVizFieldMapping) => {



            commit({
                dataAppVizUuid: newDataAppVizUuid,
                fieldMapping,
                optionValues: {},
            });
        },
        [commit],
    );

    const clearDataAppViz = useCallback(() => commit(null), [commit]);

    const setDataAppVizVersion = useCallback(
        (dataAppVizVersion: number) => {
            const selected = configRef.current;
            if (
                selected === null ||
                selected.dataAppVizVersion === dataAppVizVersion
            ) {
                return;
            }
            commit({ ...selected, dataAppVizVersion });
        },
        [commit],
    );

    const upgradeDataAppVizVersion = useCallback(
        (
            dataAppVizVersion: number,
            fieldMapping: DataAppVizFieldMapping,
            optionValues: DataAppVizOptionValues,
        ) => {
            const selected = configRef.current;
            if (selected === null) return;
            commit({
                ...selected,
                dataAppVizVersion,
                fieldMapping,
                optionValues,
            });
        },
        [commit],
    );

    const setField = useCallback(
        (fieldName: string, fieldId: string | string[] | null) => {
            const selected = configRef.current;
            if (selected === null) return;
            const fieldMapping = { ...selected.fieldMapping };
            if (Array.isArray(fieldId)) {
                fieldMapping[fieldName] = fieldId;
            } else if (fieldId === null) {
                delete fieldMapping[fieldName];
            } else {
                fieldMapping[fieldName] = fieldId;
            }
            commit({ ...selected, fieldMapping });
        },
        [commit],
    );

    const setOption = useCallback(
        (
            dataAppVizUuid: string,
            optionName: string,
            value: DataAppVizOptionValue,
        ) => {



            if (!isOwningChartConfigRef.current) return;
            const selected = configRef.current;
            if (selected === null || dataAppVizUuid !== selected.dataAppVizUuid)
                return;
            commit({
                ...selected,
                optionValues: { ...selected.optionValues, [optionName]: value },
            });
        },
        [commit],
    );

    return {
        validConfig: config,
        dataAppVizUuid: config?.dataAppVizUuid ?? null,
        setDataAppVizUuid,
        setDataAppVizVersion,
        upgradeDataAppVizVersion,
        clearDataAppViz,
        setField,
        setOption,
    };
};

export default useDataAppVizVisualizationConfig;
