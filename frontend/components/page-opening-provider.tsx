"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { UserPreferences, WhoAmI } from "@/lib/contracts.gen";
import {
  isBusinessDetailHref,
  pageOpeningSignalKey,
  withPageSpace,
  type PageOpenMode,
} from "@/lib/page-opening";
import { useLocale } from "@/i18n/provider";
import { useSpace } from "@/components/space-provider";

type PageOpeningValue = {
  mode: PageOpenMode;
  setMode: (mode: PageOpenMode) => Promise<void>;
  saving: boolean;
  ready: boolean;
  error: string | null;
  authenticated: boolean;
  account: string | null;
};
const Context = createContext<PageOpeningValue | null>(null);


export function PageOpeningProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useLocale();
  const client = useQueryClient();
  const [identityChanging, setIdentityChanging] = useState(false);
  const identity = useQuery({
    queryKey: ["whoami"],
    queryFn: ({ signal }) => api.get<WhoAmI>("/auth/me", signal),
    enabled: pathname !== "/login",
    retry: false,
  });
  const account =
    pathname !== "/login" &&
    !identityChanging &&
    !identity.isError &&
    identity.data?.actor_type === "user"
      ? JSON.stringify([identity.data.tenant_id, identity.data.actor_id])
      : null;
  const currentAccount = useRef(account);
  currentAccount.current = account;
  const identityGeneration = useRef(0);
  const pendingSaves = useRef(new Map<AbortController, string>());
  const key = useMemo(() => ["page-opening", account] as const, [account]);
  const preferences = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<UserPreferences>("/users/me/preferences", signal),
    enabled: !!account,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const mutation = useMutation({
    mutationFn: async ({ mode, account }: { mode: PageOpenMode; account: string }) => {
      if (account !== currentAccount.current)
        throw new DOMException("Account changed", "AbortError");
      const controller = new AbortController();
      pendingSaves.current.set(controller, account);
      try {
        return await api.put<UserPreferences>(
          "/users/me/preferences",
          { page_open_mode: mode },
          controller.signal,
        );
      } finally {
        pendingSaves.current.delete(controller);
      }
    },
    onSuccess: (saved, variables) => {
      if (variables.account !== currentAccount.current) return;
      client.setQueryData(["page-opening", variables.account], saved);
      try {

        localStorage.setItem(
          pageOpeningSignalKey(variables.account),
          JSON.stringify({ mode: saved.page_open_mode, at: Date.now() }),
        );
      } catch {

      }
    },
  });

  useEffect(() => {
    for (const [controller, owner] of pendingSaves.current) {
      if (owner !== account) controller.abort();
    }
  }, [account]);

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === "shuzi.access_token" || event.key === null) {
        const ticket = ++identityGeneration.current;
        currentAccount.current = null;
        for (const controller of pendingSaves.current.keys()) controller.abort();
        setIdentityChanging(true);
        void client.cancelQueries({ queryKey: ["page-opening"] });
        void client.invalidateQueries({ queryKey: ["page-opening"], refetchType: "none" });
        void client.invalidateQueries({ queryKey: ["whoami"] }).finally(() => {
          if (ticket === identityGeneration.current) setIdentityChanging(false);
        });
      } else if (
        currentAccount.current &&
        event.key === pageOpeningSignalKey(currentAccount.current)
      ) {
        void client.invalidateQueries({
          queryKey: ["page-opening", currentAccount.current],
          exact: true,
        });
      }
    };
    window.addEventListener("storage", changed);
    return () => {
      identityGeneration.current++;
      for (const controller of pendingSaves.current.keys()) controller.abort();
      window.removeEventListener("storage", changed);
    };
  }, [client]);


  const ready = !!account && preferences.data !== undefined;
  const setMode = useCallback(
    async (mode: PageOpenMode) => {
      if (
        !account ||
        account !== currentAccount.current ||
        !ready ||
        (mutation.isPending && mutation.variables?.account === account)
      )
        return;
      await mutation.mutateAsync({ mode, account });
    },
    [account, ready, mutation],
  );
  const failure =
    account && mutation.variables?.account === account && mutation.error
      ? mutation.error
      : account && preferences.error;
  const value: PageOpeningValue = {
    mode: account ? (preferences.data?.page_open_mode ?? "app_tabs") : "app_tabs",
    setMode,
    ready,
    saving: mutation.isPending && mutation.variables?.account === account,
    error: failure ? (failure instanceof Error ? failure.message : t("common:networkError")) : null,
    authenticated: !!account,
    account,
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function usePageOpening(): PageOpeningValue {
  const value = useContext(Context);
  if (!value) throw new Error("usePageOpening requires PageOpeningProvider");
  return value;
}


export function usePageOpeningNavigation() {
  const { mode, ready } = usePageOpening();
  const { current } = useSpace();
  const router = useRouter();
  const openPage = useCallback(
    (href: string) => {
      if (ready && mode === "browser_tabs")
        window.open(withPageSpace(href, current?.id ?? null), "_blank", "noopener,noreferrer");
      else router.push(href);
    },
    [mode, ready, current?.id, router],
  );
  return { openPage };
}


export function PageOpeningLinkSync() {
  const { mode, ready } = usePageOpening();
  const { openPage } = usePageOpeningNavigation();
  useEffect(() => {
    if (!ready || mode !== "browser_tabs") return;
    const clicked = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.download ||
        link.target ||
        link.closest('[data-page-navigation="current"]')
      )
        return;
      const url = new URL(link.href, window.location.href);
      const href = url.pathname + url.search + url.hash;
      if (url.origin !== window.location.origin || !isBusinessDetailHref(href)) return;
      event.preventDefault();
      event.stopPropagation();
      openPage(href);
    };

    window.addEventListener("click", clicked, true);
    return () => window.removeEventListener("click", clicked, true);
  }, [mode, ready, openPage]);
  return null;
}
