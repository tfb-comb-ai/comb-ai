"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { I18nextProvider } from "react-i18next";
import { api } from "@/lib/api";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "./config";
import { LocalePreferences, localeStorageKey } from "./preferences";
import { getLocale, i18n, setRuntimeLocale, subscribeLocale, translate } from "./runtime";

type LocaleContextValue = {
  locale: Locale;
  setLocale(locale: Locale): Promise<void>;
  t: typeof translate;
  bindAccount(account: string | null): () => void;
};
const Context = createContext<LocaleContextValue | null>(null);
export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, () => DEFAULT_LOCALE);
  const preferences = useRef(new LocalePreferences(null, []));
  const saveQueue = useRef(Promise.resolve());
  const selection = useRef(0);
  const accountRequest = useRef<{ account: string; ready: Promise<boolean> } | null>(null);
  useEffect(() => {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {

    }
    preferences.current = new LocalePreferences(storage, navigator.languages);
    void setRuntimeLocale(preferences.current.locale).catch(() => {});
    const sync = (event: StorageEvent) => {
      if (event.key !== localeStorageKey(preferences.current.account)) return;
      selection.current++;
      preferences.current.refresh();
      void setRuntimeLocale(preferences.current.locale).catch(() => {});
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.locale = locale;
    const title = translate("common:appTitle");
    const restoreTitle = () => {
      if (document.title !== title) document.title = title;
    };
    restoreTitle();

    const observer = new MutationObserver(restoreTitle);
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [locale]);
  const setLocale = useCallback(async (next: Locale) => {
    const ticket = ++selection.current;
    preferences.current.select(next);
    const account = preferences.current.account;
    const request = accountRequest.current;
    await setRuntimeLocale(next);
    if (ticket !== selection.current || !account || !request || request.account !== account) return;

    const save = saveQueue.current
      .catch(() => {})
      .then(async () => {
        if (
          !(await request.ready) ||
          ticket !== selection.current ||
          account !== preferences.current.account ||
          request !== accountRequest.current
        )
          return;
        await api.put("/users/me/preferences", { locale: next });
      });
    saveQueue.current = save;
    await save;
  }, []);
  const bindAccount = useCallback((account: string | null) => {
    selection.current++;
    accountRequest.current = null;
    preferences.current.bind(account);
    void setRuntimeLocale(preferences.current.locale).catch(() => {});
    if (!account) return () => {};
    const ticket = preferences.current.ticket();
    const controller = new AbortController();

    const request = { account, ready: Promise.resolve(false) };
    accountRequest.current = request;
    request.ready = api
      .get<{ locale: Locale | null }>("/users/me/preferences", controller.signal)
      .then((result) => {
        if (request !== accountRequest.current || account !== preferences.current.account)
          return false;
        const valid = result.locale === null || normalizeLocale(result.locale) !== null;
        const next = normalizeLocale(result.locale);
        if (valid && preferences.current.restore(ticket, next))
          void setRuntimeLocale(preferences.current.locale).catch(() => {});
        return valid;
      })
      .catch(() => false);
    return () => controller.abort();
  }, []);
  const value = useMemo(
    () => ({ locale, setLocale, t: translate, bindAccount }),
    [locale, setLocale, bindAccount],
  );
  return (
    <I18nextProvider i18n={i18n}>
      <Context.Provider value={value}>{children}</Context.Provider>
    </I18nextProvider>
  );
}
export function useLocale(): LocaleContextValue {
  const value = useContext(Context);
  if (!value) throw new Error("useLocale requires LocaleProvider");
  return value;
}
