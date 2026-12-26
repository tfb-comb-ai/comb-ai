"use client";


import "@mantine/core/styles.css";
import "@mantine/dates/styles.css";
import { useTheme } from "next-themes";
import { useRef, type ReactNode } from "react";
import { MemoryRouter } from "react-router";
import ChartColorMappingContextProvider from "../../frontend/hooks/useChartColorConfig/ChartColorMappingContextProvider";
import AppProvider from "../../frontend/providers/App/AppProvider";
import MantineProvider from "../../frontend/providers/MantineProvider";
import ReactQueryProvider from "../../frontend/providers/ReactQuery/ReactQueryProvider";

export function InlineScope({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();
  const scheme = resolvedTheme === "dark" ? "dark" : "light";
  const root = useRef<HTMLDivElement>(null);
  return (
    <ReactQueryProvider>
      <MantineProvider
        themeOverride={{}}
        notificationsLimit={3}
        forceColorScheme={scheme}
        cssVariablesSelector=".lightdash-root"
        getRootElement={() => root.current ?? undefined}
        syncBodyColorMode={false}
      >
        <div ref={root} className="lightdash-root" data-slot="inline-chart-root">
          <AppProvider>
            <MemoryRouter>
              <ChartColorMappingContextProvider>{children}</ChartColorMappingContextProvider>
            </MemoryRouter>
          </AppProvider>
        </div>
      </MantineProvider>
    </ReactQueryProvider>
  );
}
