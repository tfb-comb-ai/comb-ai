import { detectLocale, normalizeLocale, type Locale } from "./config";
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export const localeStorageKey = (account: string | null) =>
  account ? `shuzi.locale.user:${account}` : "shuzi.locale.guest";
type Ticket = { account: string | null; revision: number };

export class LocalePreferences {
  locale: Locale;
  account: string | null = null;
  private revision = 0;
  constructor(
    private readonly storage: PreferenceStorage | null,
    private readonly languages: readonly string[],
  ) {
    this.locale = this.read();
  }
  private read(): Locale {
    try {
      return (
        normalizeLocale(this.storage?.getItem(localeStorageKey(this.account))) ??
        detectLocale(this.languages)
      );
    } catch {
      return detectLocale(this.languages);
    }
  }
  private write(): void {
    try {
      this.storage?.setItem(localeStorageKey(this.account), this.locale);
    } catch {

    }
  }
  bind(account: string | null): void {
    if (account === this.account) return;
    const previousAccount = this.account;
    this.account = account;
    this.revision++;
    this.locale = this.read();


    if (account && previousAccount === null) {
      try {
        if (normalizeLocale(this.storage?.getItem(localeStorageKey(account))) === null) {
          this.locale =
            normalizeLocale(this.storage?.getItem(localeStorageKey(null))) ?? this.locale;
        }
      } catch {

      }
    }
  }
  select(locale: Locale): void {
    this.revision++;
    this.locale = locale;
    this.write();
  }
  ticket(): Ticket {
    return { account: this.account, revision: this.revision };
  }
  restore(ticket: Ticket, locale: Locale | null): boolean {
    if (ticket.account !== this.account || ticket.revision !== this.revision || locale === null)
      return false;
    this.locale = locale;
    this.write();
    return true;
  }
  refresh(): void {
    this.revision++;
    this.locale = this.read();
  }
}
