// @ts-nocheck
import { useEffect, useRef, type FC } from 'react';
import { useLocation } from 'react-router';
import { ChartColorMappingContext } from './context';





const ChartColorMappingContextProvider: FC<React.PropsWithChildren<{}>> = ({
    children,
}) => {
    const location = useLocation();






    const colorMappings = useRef(new Map<string, Map<string, number>>());











    useEffect(() => {
        if (colorMappings.current.size > 0) {
            colorMappings.current = new Map<string, Map<string, number>>();
        }
    }, [location.pathname]);

    return (
        <ChartColorMappingContext.Provider
            value={{
                colorMappings: colorMappings.current,
            }}
        >
            {children}
        </ChartColorMappingContext.Provider>
    );
};

export default ChartColorMappingContextProvider;
