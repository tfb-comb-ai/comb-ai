"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { ThemeProvider, useTheme } from "next-themes";
import {
  FONT_KEY,
  LAYOUT_KEY,
  MODE_KEY,
  PRESET_KEY,
  RADIUS_KEY,
  SCALE_KEY,
  SCHEME_KEY,
  THEME_KEY,
  parseFont,
  parseLayout,
  parseMode,
  parsePreset,
  parseRadius,
  parseScale,
  parseScheme,
  parseTheme,
  type ColorMode,
  type ContentLayout,
  type ThemeFont,
  type ThemeId,
  type ThemePreset,
  type ThemeRadius,
  type ThemeScale,
  type ThemeScheme,
} from "@/lib/appearance";
import { COLOR_SCHEMES } from "@/lib/color-schemes.gen";
import { watchCombDay } from "@/lib/comb-week";

function withViewTransition(update: () => void) {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;


  if (
    reduceMotion ||
    document.visibilityState === "hidden" ||
    typeof document.startViewTransition !== "function"
  ) {
    update();
    return;
  }
  const transition = document.startViewTransition(update);









  const swallowAbort = (error: unknown) => {
    if (error instanceof Error && ["AbortError", "InvalidStateError"].includes(error.name)) return;
    console.error(error);
  };
  transition.ready.catch(swallowAbort);
  transition.finished.catch(swallowAbort);
  transition.updateCallbackDone.catch(swallowAbort);
}




type Axis<T extends string> = {
  key: string;
  attr: string;
  parse: (value: unknown) => T;
  fallback: T;
};



const PRESET_AXIS: Axis<ThemePreset> = {
  key: PRESET_KEY,
  attr: "data-preset",
  parse: parsePreset,
  fallback: "default",
};
const RADIUS_AXIS: Axis<ThemeRadius> = {
  key: RADIUS_KEY,
  attr: "data-radius",
  parse: parseRadius,
  fallback: "default",
};
const SCALE_AXIS: Axis<ThemeScale> = {
  key: SCALE_KEY,
  attr: "data-scale",
  parse: parseScale,
  fallback: "default",
};
const SCHEME_AXIS: Axis<ThemeScheme> = {
  key: SCHEME_KEY,
  attr: "data-scheme",
  parse: parseScheme,
  fallback: "default",
};
const FONT_AXIS: Axis<ThemeFont> = {
  key: FONT_KEY,
  attr: "data-font",
  parse: parseFont,
  fallback: "default",
};
const CONTENT_LAYOUT_AXIS: Axis<ContentLayout> = {
  key: LAYOUT_KEY,
  attr: "data-layout",
  parse: parseLayout,
  fallback: "full",
};

function useAxis<T extends string>(axis: Axis<T>) {
  const [value, _setValue] = useState<T>(axis.fallback);
  useEffect(() => {


    const initial = axis.parse(document.documentElement.getAttribute(axis.attr));
    _setValue(initial);
  }, [axis]);



  const write = (next: T) => {
    document.documentElement.setAttribute(axis.attr, next);
    _setValue(next);
  };
  const store = (next: T) => {
    try {
      localStorage.setItem(axis.key, next);
    } catch {}
  };
  const setValue = (next: T) => {
    withViewTransition(() => write(next));
    store(next);
  };


  return [value, setValue, { write, store }] as const;
}

type AppearanceContextType = {
  theme: ThemeId;
  mode: ColorMode;
  resolvedMode: "light" | "dark";
  preset: ThemePreset;
  radius: ThemeRadius;
  scale: ThemeScale;
  font: ThemeFont;
  contentLayout: ContentLayout;
  scheme: ThemeScheme;
  setTheme: (value: ThemeId) => void;
  setMode: (value: ColorMode) => void;
  setPreset: (value: ThemePreset) => void;
  setRadius: (value: ThemeRadius) => void;
  setScale: (value: ThemeScale) => void;
  setFont: (value: ThemeFont) => void;
  setContentLayout: (value: ContentLayout) => void;
  setScheme: (value: ThemeScheme) => void;
};

const Context = createContext<AppearanceContextType>({
  theme: "minimal",
  mode: "system",
  resolvedMode: "light",
  preset: "default",
  radius: "default",
  scale: "default",
  font: "default",
  contentLayout: "full",
  scheme: "default",
  setTheme: () => {},
  setMode: () => {},
  setPreset: () => {},
  setRadius: () => {},
  setScale: () => {},
  setFont: () => {},
  setContentLayout: () => {},
  setScheme: () => {},
});

function DesignProvider({ children }: { children: React.ReactNode }) {
  const [design, setDesign] = useState<ThemeId>("minimal");
  const color = useTheme();
  const [mounted, setMounted] = useState(false);
  const [preset, setPreset, presetIo] = useAxis(PRESET_AXIS);
  const [scheme, setScheme, schemeIo] = useAxis(SCHEME_AXIS);
  const [radius, setRadius] = useAxis(RADIUS_AXIS);
  const [scale, setScale] = useAxis(SCALE_AXIS);
  const [font, setFont] = useAxis(FONT_AXIS);
  const [contentLayout, setContentLayout] = useAxis(CONTENT_LAYOUT_AXIS);
  const apply = (value: ThemeId) => {
    withViewTransition(() => {
      document.documentElement.dataset.theme = value;
      setDesign(value);
    });
  };


  const chooseScheme = (value: ThemeScheme) => {
    const next = parseScheme(value);
    const bound =
      next === "week" ? "minimal" : COLOR_SCHEMES.find((item) => item.id === next)?.theme;
    withViewTransition(() => {
      schemeIo.write(next);
      if (next !== "default") {
        presetIo.write("default");
        if (bound) {
          document.documentElement.dataset.theme = bound;
          setDesign(bound);
        }
      }
    });
    schemeIo.store(next);
    if (next !== "default") {
      presetIo.store("default");
      if (bound) {
        try {
          localStorage.setItem(THEME_KEY, bound);
        } catch {}
      }
    }
  };
  const choosePreset = (value: ThemePreset) => {
    if (scheme === "default") return setPreset(value);
    withViewTransition(() => {
      presetIo.write(value);
      schemeIo.write("default");
    });
    presetIo.store(value);
    schemeIo.store("default");
  };

  useEffect(
    () =>
      watchCombDay((day) => {
        document.documentElement.dataset.combDay = String(day);
      }),
    [],
  );
  useEffect(() => {
    setMounted(true);
    const restore = (value: unknown) => {
      const theme = parseTheme(value);
      apply(theme);


      if (value === "hex") {
        try {
          localStorage.setItem(THEME_KEY, theme);
        } catch {}
      }
    };
    restore(document.documentElement.dataset.theme);
    const sync = (event: StorageEvent) => {
      if (event.key === THEME_KEY || event.key === null) restore(event.newValue);
      if (event.key === MODE_KEY || event.key === null) color.setTheme(parseMode(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color.setTheme]);
  return (
    <Context.Provider
      value={{
        theme: design,
        mode: mounted ? parseMode(color.theme) : "system",
        resolvedMode: mounted && color.resolvedTheme === "dark" ? "dark" : "light",
        preset,
        radius,
        scale,
        font,
        contentLayout,
        scheme,
        setTheme: (value) => {
          const theme = parseTheme(value);
          apply(theme);
          try {


            if (localStorage.getItem(SCHEME_KEY) === null) localStorage.setItem(SCHEME_KEY, scheme);
            localStorage.setItem(THEME_KEY, theme);
          } catch {}
        },
        setMode: (value) => withViewTransition(() => color.setTheme(value)),
        setPreset: choosePreset,
        setRadius,
        setScale,
        setFont,
        setContentLayout,
        setScheme: chooseScheme,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      storageKey={MODE_KEY}
      enableSystem
      disableTransitionOnChange
    >
      <DesignProvider>{children}</DesignProvider>
    </ThemeProvider>
  );
}
export const useAppearance = () => useContext(Context);
