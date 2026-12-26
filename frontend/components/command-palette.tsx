"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Monitor, Moon, Search, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { useAppearance } from "@/components/appearance/provider";
import { iconForTab } from "@/components/page-tabs";
import { usePageTabs } from "@/components/page-tabs-provider";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useWhoAmI } from "@/lib/hooks";
import { navFor } from "@/lib/nav";
import { displayTabLabel } from "@/lib/page-tabs";
import { useSpace } from "@/components/space-provider";
import { useGovernance } from "@/lib/authorization-hooks";
import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { isBusinessDetailHref } from "@/lib/page-opening";
import { paletteGroups } from "@/lib/palette-groups";

import "@/components/report-center/palette";
import "@/components/metric-center/palette";








export function CommandPalette() {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  const { openPage } = usePageOpeningNavigation();
  const { tabs } = usePageTabs();
  const { data } = useWhoAmI();
  const { current } = useSpace();
  const resources = useGovernance(current?.id ?? "", "resources", !!current);
  const { setMode } = useAppearance();
  const [open, setOpen] = useState(false);

  const [modifier, setModifier] = useState<string | null>(null);

  useEffect(() => {
    setModifier(/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl");
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };

    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("shuzi:command-palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("shuzi:command-palette", onOpen);
    };
  }, []);

  const sections = useMemo(
    () =>
      navFor(data?.role, current?.permissions, resources.data?.items, current?.id)
        .map((section) => ({
          ...section,
          items: section.items.filter((item) => item.status === "ready" && item.href),
        }))
        .filter((section) => section.items.length > 0),
    [data?.role, current?.permissions, current?.id, resources.data?.items, uiLocale],
  );

  const go = (href: string) => {
    setOpen(false);
    if (isBusinessDetailHref(href)) openPage(href);
    else router.push(href);
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label={translate("host:m_a2b6496b1db7")}
        className="text-muted-foreground gap-2 pr-1.5 max-md:size-7 max-md:px-0"
      >
        <Search className="size-4" />
        <span className="max-md:hidden">{translate("host:m_5d5b3fad865d")}</span>
        {modifier ? (
          <kbd className="bg-muted text-muted-foreground border-border rounded-[5px] border px-1.5 font-sans text-[11px] leading-5 max-md:hidden">
            {modifier} K
          </kbd>
        ) : null}
      </Button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={translate("host:m_898d72674f83")}
        description={translate("host:m_cc099c791bfb")}
        className="palette sm:max-w-2xl"
      >
        <PaletteBody
          tabs={tabs}
          sections={sections}
          onGo={go}
          onMode={(mode) => {
            setOpen(false);
            setMode(mode);
          }}
        />
      </CommandDialog>
    </>
  );
}

type Section = ReturnType<typeof navFor>[number];

function PaletteBody({
  tabs,
  sections,
  onGo,
  onMode,
}: {
  tabs: ReturnType<typeof usePageTabs>["tabs"];
  sections: Section[];
  onGo: (href: string) => void;
  onMode: (mode: "light" | "dark" | "system") => void;
}) {
  const { locale: uiLocale } = useLocale();
  const [query, setQuery] = useState("");

  return (
    <Command>
      <CommandInput
        placeholder={translate("host:m_90403ab9d546")}
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="max-h-80">
        <CommandEmpty>{translate("host:m_277768b71a02")}</CommandEmpty>
        {paletteGroups().map(({ key, Group }) => (
          <Group key={key} query={query} onGo={onGo} />
        ))}
        {tabs.length > 1 ? (
          <CommandGroup heading={translate("host:m_76ef4ba66457")}>
            {tabs.map((tab) => {
              const Icon = iconForTab(tab);
              return (
                <CommandItem
                  key={`tab:${tab.path}`}
                  value={translate("host:m_ad7a4f0c6eb5", {
                    v0: displayTabLabel(tab),
                    v1: tab.path,
                  })}
                  onSelect={() => onGo(tab.path)}
                >
                  {Icon ? <Icon /> : null}
                  <span className="truncate">{displayTabLabel(tab)}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ) : null}
        {sections.map((section) => (
          <CommandGroup key={section.key} heading={section.label}>
            {section.items.map((item) => (
              <CommandItem
                key={item.key}
                value={`${section.label} ${item.label} ${item.href}`}
                onSelect={() => onGo(item.href!)}
              >
                <item.icon />
                {localizedRecordField(item, "label", uiLocale)}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandGroup heading={translate("host:m_86a63f23a076")}>
          <CommandItem value={translate("host:m_27afc136d620")} onSelect={() => onMode("light")}>
            <Sun /> {translate("host:m_aa0819dfc4d8")}{" "}
          </CommandItem>
          <CommandItem value={translate("host:m_30352a380e3a")} onSelect={() => onMode("dark")}>
            <Moon /> {translate("host:m_a6b75d068032")}{" "}
          </CommandItem>
          <CommandItem value={translate("host:m_65d8c8d35483")} onSelect={() => onMode("system")}>
            <Monitor /> {translate("host:m_217cfe7db1e3")}{" "}
          </CommandItem>
        </CommandGroup>
      </CommandList>
      <div className="text-muted-foreground border-border flex items-center gap-4 border-t px-3 py-2 text-xs max-sm:hidden">
        <span>{translate("host:m_38c3e006ea52")}</span>
        <span>{translate("host:m_1c9dc93db043")}</span>
        <span>{translate("host:m_412bd6bd4b88")}</span>
      </div>
    </Command>
  );
}
