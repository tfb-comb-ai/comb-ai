// @ts-nocheck
import { createContext, useContext } from 'react';

export const CustomMetricSourceContext = createContext<string | undefined>(
    undefined,
);


export const useCustomMetricSourceId = () =>
    useContext(CustomMetricSourceContext);
