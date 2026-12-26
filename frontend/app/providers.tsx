"use client";


import "@/ee";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { MotionConfig } from "motion/react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppearanceProvider } from "@/components/appearance/provider";
import { DeleteProvider } from "@/components/recycle/provider";
import { LocaleProvider } from "@/i18n/provider";
import { AccountLocaleSync } from "@/i18n/account-sync";
import { BrandFavicon } from "@/components/brand/brand-favicon";
import { PageOpeningProvider } from "@/components/page-opening-provider";
import { ApiError } from "@/lib/api";
import { installClientErrorReporting } from "@/lib/client-errors";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";



function ReducedMotion({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion={usePrefersReducedMotion() ? "always" : "never"}>
      {children}
    </MotionConfig>
  );
}


function askLegal(client: QueryClient, error: unknown) {
  if (error instanceof ApiError && error.params?.reason === "legal_reconsent_required")
    void client.invalidateQueries({ queryKey: ["legal-pending"] });
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => {
    const created: QueryClient = new QueryClient({
      queryCache: new QueryCache({ onError: (error) => askLegal(created, error) }),
      mutationCache: new MutationCache({ onError: (error) => askLegal(created, error) }),
      defaultOptions: {
        queries: {

          staleTime: 30_000,
          refetchOnWindowFocus: false,
          retry: (failureCount, error) => {

            if (error instanceof ApiError) {
              if (error.isAuthError || error.status < 500) return false;
            }
            return failureCount < 2;
          },
        },
      },
    });
    return created;
  });


  useEffect(installClientErrorReporting, []);

  return (
    <ReducedMotion>
      <LocaleProvider>
        <AppearanceProvider>
          <QueryClientProvider client={client}>
            <AccountLocaleSync />
            <BrandFavicon />
            <PageOpeningProvider>
              <TooltipProvider delayDuration={200}>
                <DeleteProvider>{children}</DeleteProvider>
              </TooltipProvider>
            </PageOpeningProvider>
            <Toaster position="bottom-right" />
          </QueryClientProvider>
        </AppearanceProvider>
      </LocaleProvider>
    </ReducedMotion>
  );
}
